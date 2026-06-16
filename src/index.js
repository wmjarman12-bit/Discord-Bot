const fs = require('node:fs');
const path = require('node:path');
const cron = require('node-cron');
const dotenv = require('dotenv');
const { Client, Collection, Events, GatewayIntentBits, REST, Routes, EmbedBuilder } = require('discord.js');
const { ensureDataFile, loadJson, saveJson } = require('./utils/dataStore');

dotenv.config();

// Startup debug: record process information to help identify which copy is running
try {
  console.log('startup-info', {
    pid: process.pid,
    cwd: process.cwd(),
    filename: __filename,
    argv: process.argv,
    execPath: process.execPath
  });
} catch (e) {
  console.warn('startup-info failed', e);
}

const requiredEnv = ['GUILD_ID', 'STAFF_ROLE_ID', 'TIMEOFF_CHANNEL_ID', 'TIMEOFF_ACTIVE_CHANNEL_ID', 'FLIGHTREPORT_CHANNEL_ID'];
for (const name of requiredEnv) {
  if (!process.env[name]) {
    throw new Error(`Environment variable ${name} is required.`);
  }
}

const staffToken = (process.env.STAFF_DISCORD_TOKEN || '').trim().replace(/^["']|["']$/g, '') || null;
const memberToken = (process.env.MEMBER_DISCORD_TOKEN || '').trim().replace(/^["']|["']$/g, '') || null;
if (!staffToken && !memberToken) {
  throw new Error('At least one of STAFF_DISCORD_TOKEN or MEMBER_DISCORD_TOKEN must be set in environment.');
}

// Debug: log token lengths (not the actual token for security)
if (staffToken) console.log(`Staff token loaded: ${staffToken.length} characters`);
if (memberToken) console.log(`Member token loaded: ${memberToken.length} characters`);

const guildId = process.env.GUILD_ID;
const staffRoleId = process.env.STAFF_ROLE_ID;
const memberRoleId = process.env.MEMBER_ROLE_ID || null;
const activeTimeoffChannelId = process.env.TIMEOFF_ACTIVE_CHANNEL_ID;
const weeklyCron = process.env.WEEKLY_DM_CRON || '0 0 * * 0';
const dataPath = path.join(__dirname, '..', 'data');
const flightDataFile = path.join(dataPath, 'flightSubmissions.json');

ensureDataFile(flightDataFile, {});

function createBot({ token, name, commandFiles = [] }) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.DirectMessages],
    partials: ['CHANNEL']
  });

  client.commands = new Collection();

  const commandsPath = path.join(__dirname, 'commands');
  for (const file of fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'))) {
    if (commandFiles.length && !commandFiles.includes(file)) continue;
    const command = require(path.join(commandsPath, file));
    client.commands.set(command.data.name, command);
  }

  client.once(Events.ClientReady, async () => {
    console.log(`${name} logged in as ${client.user.tag}`);

    const rest = new REST({ version: '10' }).setToken(token);
    try {
      await rest.put(Routes.applicationGuildCommands(client.user.id, guildId), {
        body: client.commands.map((command) => command.data.toJSON())
      });
      console.log(`${name} registered ${client.commands.size} guild commands.`);
    } catch (error) {
      console.error(`${name} failed to register commands:`, error);
    }
  });

  const { pendingTimeoff } = require('./state');

  function parseTimeoffEmbed(embed) {
    if (!embed?.fields) return null;
    const data = {};
    for (const field of embed.fields) {
      const key = field.name.toLowerCase().replace(/\s+/g, '_');
      data[key] = field.value;
    }
    return data;
  }

  function extractUserId(mention) {
    const match = mention?.match(/<@!?(\d+)>/);
    return match ? match[1] : null;
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      // Chat command handling
      if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;
        try {
          await command.execute(interaction, { client, dataDir: dataPath });
        } catch (error) {
          console.error(`Error executing ${interaction.commandName}:`, error);
          try {
            if (interaction.replied || interaction.deferred) {
              await interaction.followUp({ content: 'There was an error while executing this command.', ephemeral: true }).catch(e => console.warn('followUp failed:', e));
            } else {
              await interaction.reply({ content: 'There was an error while executing this command.', ephemeral: true }).catch(e => console.warn('reply failed:', e));
            }
          } catch (finalErr) {
            console.warn('Final error while handling failed command:', finalErr);
          }
        }
        return;
      }

      // Button interactions (confirmation flow or channel approvals)
      if (interaction.isButton()) {
        try {
          console.log('button interaction:', {
            id: interaction.id,
            customId: interaction.customId,
            userId: interaction.user?.id,
            messageId: interaction.message?.id,
            createdTimestamp: interaction.createdTimestamp
          });
        } catch (logErr) {
          console.warn('failed to log interaction debug', logErr);
        }
        const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');

        // Requester DM button flow
        if (['timeoff_confirm', 'timeoff_edit', 'timeoff_cancel'].includes(interaction.customId)) {
          const userId = interaction.user.id;
          const pending = pendingTimeoff.get(userId);
          if (!pending) return interaction.reply({ content: 'No pending timeoff request found.', ephemeral: true });

          if (interaction.customId === 'timeoff_confirm') {
            try {
              await interaction.update({ content: 'Confirmed — posting request.', components: [] });
            } catch (e) {
              console.warn('confirm: update failed', e);
            }

            try {
              const guild = await client.guilds.fetch(guildId);
              const channel = guild.channels.cache.get(pending.timeoffChannelId) ?? (await guild.channels.fetch(pending.timeoffChannelId));
              if (channel) {
                const embed = new EmbedBuilder()
                  .setTitle('Time Off Request')
                  .addFields(
                    { name: 'From', value: `<@${pending.requesterId}>`, inline: true },
                    { name: 'Start Date', value: pending.startDate, inline: true },
                    { name: 'End Date', value: pending.endDate, inline: true },
                    { name: 'Reason', value: pending.reason }
                  )
                  .setColor(0x00ae86)
                  .setTimestamp(new Date());

                const row = new ActionRowBuilder().addComponents(
                  new ButtonBuilder().setCustomId(`timeoff_approve:${pending.requesterId}`).setLabel('Approve').setStyle(ButtonStyle.Success),
                  new ButtonBuilder().setCustomId(`timeoff_deny:${pending.requesterId}`).setLabel('Deny').setStyle(ButtonStyle.Danger)
                );

                const posted = await channel.send({ embeds: [embed], components: [row] }).catch(e => { console.error('post to channel failed', e); return null; });
                if (!posted) {
                  console.warn('confirm: failed to post message to channel');
                } else {
                  try { console.log('confirm: posted request', { messageId: posted.id, channelId: channel.id, requesterId: pending.requesterId }); } catch(_) {}
                }
              } else {
                console.warn('confirm: channel not found', pending.timeoffChannelId);
              }
            } catch (postErr) {
              console.error('confirm: failed to post request', postErr);
            }

            pendingTimeoff.delete(userId);
            return;
          }

          if (interaction.customId === 'timeoff_cancel') {
            try {
              await interaction.update({ content: 'Cancelled — your request was not posted.', components: [] });
            } catch (e) {
              console.warn('cancel: update failed', e);
            }
            pendingTimeoff.delete(userId);
            return;
          }

          if (interaction.customId === 'timeoff_edit') {
            // show modal to edit start/end dates and reason
            const { ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
            const modal = new ModalBuilder().setCustomId('timeoff_edit_modal').setTitle('Edit Time Off Request');
            const startDateInput = new TextInputBuilder().setCustomId('start_date').setLabel('Start Date').setStyle(TextInputStyle.Short).setRequired(true).setValue(pending.startDate);
            const endDateInput = new TextInputBuilder().setCustomId('end_date').setLabel('End Date').setStyle(TextInputStyle.Short).setRequired(true).setValue(pending.endDate);
            const reasonInput = new TextInputBuilder().setCustomId('reason').setLabel('Reason').setStyle(TextInputStyle.Paragraph).setRequired(true).setValue(pending.reason);
            const { ActionRowBuilder: AR } = require('discord.js');
            modal.addComponents(new AR().addComponents(startDateInput), new AR().addComponents(endDateInput), new AR().addComponents(reasonInput));
            try {
              await interaction.showModal(modal);
            } catch (showErr) {
              console.error('edit: showModal failed', showErr);
              await interaction.reply({ content: 'Could not open edit dialog.', ephemeral: true });
            }
            return;
          }
        }

        // Approver flow for channel messages
        if (interaction.customId && (interaction.customId.startsWith('timeoff_approve') || interaction.customId.startsWith('timeoff_deny'))) {
          // try to extract requesterId from customId first (format: action:requesterId)
          let requesterId = null;
          const parts = interaction.customId.split(':');
          if (parts.length === 2) requesterId = parts[1];

          const embedData = parseTimeoffEmbed(interaction.message.embeds[0]);
          const startDate = embedData?.start_date;
          const endDate = embedData?.end_date;
          const dateRange = startDate && endDate ? `${startDate} — ${endDate}` : embedData?.dates || 'Unknown dates';

          if (!requesterId) {
            requesterId = extractUserId(embedData?.from);
          }

          if (!requesterId) {
            console.warn('approve: missing requesterId', {
              customId: interaction.customId,
              messageId: interaction.message.id,
              embeds: interaction.message.embeds
            });
            return interaction.reply({ content: 'This request cannot be processed.', ephemeral: true });
          }

          // verify approver has a staff role
          const staffRoleIds = (process.env.STAFF_ROLE_ID || '').split(',').map(s => s.trim()).filter(Boolean);
          const approver = interaction.member;
          const isStaff = staffRoleIds.some(rid => approver.roles.cache.has(rid));
          if (!isStaff) return interaction.reply({ content: 'Only staff may approve requests.', ephemeral: true });

          const [action] = interaction.customId.split(':');
          if (action === 'timeoff_approve') {
            const { EmbedBuilder } = require('discord.js');
            console.log('approve: handling', {
              customId: interaction.customId,
              messageId: interaction.message?.id,
              requesterId,
              approverId: interaction.user.id,
              hasMessage: !!interaction.message
            });

            let messageEdited = false;
            try {
              await interaction.deferUpdate().catch(() => null);
              if (interaction.message) {
                await interaction.message.edit({ content: `Approved by <@${interaction.user.id}>`, components: [] });
                messageEdited = true;
              } else {
                console.warn('approve: no interaction.message available');
              }
            } catch (editErr) {
              console.warn('approve: message.edit failed', editErr);
            }

            if (!messageEdited) {
              try {
                await interaction.followUp({ content: `Approved by <@${interaction.user.id}>`, ephemeral: true }).catch(() => null);
              } catch (followErr) {
                console.warn('approve: followUp failed', followErr);
              }
            }

            try {
              const user = await client.users.fetch(requesterId).catch(() => null);
              if (user) {
                await user.send(`Your time off request for ${dateRange} was approved by <@${interaction.user.id}>.`).catch(e => console.warn('dm to requester failed', e));
              }
            } catch (dmErr) {
              console.error('approve: failed to DM requester', dmErr);
            }

            try {
              const guild = await client.guilds.fetch(guildId);
              const activeChannel = guild.channels.cache.get(activeTimeoffChannelId) ?? await guild.channels.fetch(activeTimeoffChannelId).catch(() => null);
              if (activeChannel) {
                const noticeEmbed = new EmbedBuilder()
                  .setTitle('Active Time Off')
                  .setDescription('A staff member is now on approved time off.')
                  .addFields(
                    { name: 'Staff Member', value: `<@${requesterId}>`, inline: true },
                    { name: 'Start Date', value: startDate || 'Unknown', inline: true },
                    { name: 'End Date', value: endDate || 'Unknown', inline: true },
                    { name: 'Approved by', value: `<@${interaction.user.id}>` },
                    { name: 'Reason', value: embedData?.reason || 'Not provided' }
                  )
                  .setColor(0x00ae86)
                  .setTimestamp(new Date());

                await activeChannel.send({ embeds: [noticeEmbed] }).catch(e => console.warn('active channel notification failed', e));
              } else {
                console.warn('approve: active timeoff channel not found', activeTimeoffChannelId);
              }
            } catch (notifyErr) {
              console.error('approve: failed to send active timeoff notification', notifyErr);
            }

            return;
          }

          if (action === 'timeoff_deny') {
            console.log('deny: handling', {
              customId: interaction.customId,
              messageId: interaction.message?.id,
              requesterId,
              approverId: interaction.user.id,
              hasMessage: !!interaction.message
            });

            let messageEdited = false;
            try {
              await interaction.deferUpdate().catch(() => null);
              if (interaction.message) {
                await interaction.message.edit({ content: `Denied by <@${interaction.user.id}>`, components: [] });
                messageEdited = true;
              } else {
                console.warn('deny: no interaction.message available');
              }
            } catch (editErr) {
              console.warn('deny: message.edit failed', editErr);
            }

            if (!messageEdited) {
              try {
                await interaction.followUp({ content: `Denied by <@${interaction.user.id}>`, ephemeral: true }).catch(() => null);
              } catch (followErr) {
                console.warn('deny: followUp failed', followErr);
              }
            }

            try {
              const user = await client.users.fetch(requesterId).catch(() => null);
              if (user) {
                await user.send(`Your time off request for ${dates} was denied by <@${interaction.user.id}>.`).catch(e => console.warn('dm to requester failed', e));
              }
            } catch (dmErr) {
              console.error('deny: failed to DM requester', dmErr);
            }

            return;
          }
        }
      }

      // Modal submit handling
      if (interaction.isModalSubmit()) {
        if (interaction.customId === 'timeoff_edit_modal') {
          const userId = interaction.user.id;
          const pending = pendingTimeoff.get(userId);
          if (!pending) return interaction.reply({ content: 'No pending request to edit.', ephemeral: true });

          const newDates = interaction.fields.getTextInputValue('dates');
          const newReason = interaction.fields.getTextInputValue('reason');
          pending.dates = newDates;
          pending.reason = newReason;

          // update DM message embed
          try {
            const dmChannel = await interaction.user.createDM();
            const msg = await dmChannel.messages.fetch(pending.dmMessageId).catch(() => null);
            if (msg) {
              const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
              const embed = new EmbedBuilder()
                .setTitle('Confirm Time Off Request')
                .addFields(
                  { name: 'From', value: `<@${pending.requesterId}>`, inline: true },
                  { name: 'Dates', value: pending.dates, inline: true },
                  { name: 'Reason', value: pending.reason }
                )
                .setColor(0x00ae86)
                .setTimestamp(new Date());

              const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('timeoff_confirm').setLabel('Confirm').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId('timeoff_edit').setLabel('Edit').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('timeoff_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger)
              );

              await msg.edit({ embeds: [embed], components: [row] }).catch(e => console.warn('edit DM msg failed', e));
            }
          } catch (updErr) {
            console.error('modal: failed to update DM message', updErr);
          }

          return interaction.reply({ content: 'Request updated. Please confirm or cancel in the DM.', ephemeral: true });
        }
      }
    } catch (err) {
      console.error('Unhandled interaction error:', err);
    }
  });

  client.login(token).catch((e) => console.error(`${name} login error:`, e));
  return client;
}

// Staff bot: load if token provided
let staffClient = null;
if (staffToken) {
  staffClient = createBot({ token: staffToken, name: 'StaffBot', commandFiles: ['timeoff.js'] });
}

// Member bot: load if token provided; schedule reminders only when member bot exists
let memberClient = null;
if (memberToken) {
  memberClient = createBot({ token: memberToken, name: 'MemberBot', commandFiles: ['flightrequest.js'] });

  if (!cron.validate(weeklyCron)) {
    console.warn(`Invalid cron schedule: ${weeklyCron}. Weekly reminders will not run.`);
  } else {
    cron.schedule(
      weeklyCron,
      async () => {
        try {
          const submissions = loadJson(flightDataFile);
          const guild = await memberClient.guilds.fetch(guildId);
          await guild.members.fetch();

          const membersToCheck = memberRoleId
            ? (guild.roles.cache.get(memberRoleId) ?? (await guild.roles.fetch(memberRoleId))).members.values()
            : guild.members.cache.values();

          let reminderCount = 0;
          for (const member of membersToCheck) {
            if (!member) continue;
            if (member.user.bot) continue;
            if (submissions[member.id]) continue;

            try {
              await member.send(
                `Hi ${member.user.username}, please submit your weekly flight proof using /flightrequest.`
              );
              reminderCount += 1;
            } catch (sendError) {
              console.warn(`Could not DM ${member.user.tag}: ${sendError.message}`);
            }
          }

          console.log(`Weekly reminder run complete. Sent ${reminderCount} reminder DMs.`);
          // reset submissions for next week
          saveJson(flightDataFile, {});
        } catch (scheduleError) {
          console.error('Weekly reminder error:', scheduleError);
        }
      },
      { timezone: 'UTC' }
    );

    console.log(`Weekly reminder scheduled with cron: ${weeklyCron}`);
  }
}
