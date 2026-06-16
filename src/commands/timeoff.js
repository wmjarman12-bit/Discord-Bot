const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('timeoff')
    .setDescription('Request time off as a staff member.')
    .addStringOption((option) =>
      option
        .setName('start_date')
        .setDescription('Start date for time off (e.g. 2026-06-20)')
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('end_date')
        .setDescription('End date for time off (e.g. 2026-06-24)')
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('Reason for time off')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),

  async execute(interaction) {
    const guild = interaction.guild;
    const staffRoleIds = (process.env.STAFF_ROLE_ID || '').split(',').map(id => id.trim()).filter(id => id);
    const timeoffChannelId = process.env.TIMEOFF_CHANNEL_ID;

    if (!guild) {
      return interaction.reply({ content: 'This command must be used in a server.', ephemeral: true });
    }

    const member = interaction.member;
    // Debug: show member roles and configured staff role IDs
    try {
      console.log(`timeoff: member=${member.id}, memberRoles=[${member.roles.cache.map(r => r.id).join(',')}]`);
      console.log(`timeoff: configured staffRoleIds=[${staffRoleIds.join(',')}]`);
    } catch (e) {
      console.warn('timeoff: failed to log debug info', e);
    }

    const hasStaffRole = staffRoleIds.some(roleId => member.roles.cache.has(roleId));
    if (!hasStaffRole) {
      return interaction.reply({ content: 'Only staff may request time off.', ephemeral: true });
    }

    const startDate = interaction.options.getString('start_date');
    const endDate = interaction.options.getString('end_date');
    const reason = interaction.options.getString('reason');

    // Acknowledge the interaction and tell the user to confirm in DMs
    try {
      await interaction.reply({ content: 'Check your DMs to confirm your time off request.', ephemeral: true });
    } catch (e) {
      console.warn('timeoff: failed to send immediate ephemeral reply', e);
    }

    // Send a DM with confirm/edit/cancel buttons
    try {
      const dm = await member.user.createDM();
      const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');

      const embed = new EmbedBuilder()
        .setTitle('Confirm Time Off Request')
        .addFields(
          { name: 'From', value: `<@${member.id}>`, inline: true },
          { name: 'Start Date', value: startDate, inline: true },
          { name: 'End Date', value: endDate, inline: true },
          { name: 'Reason', value: reason }
        )
        .setColor(0x00ae86)
        .setTimestamp(new Date());

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('timeoff_confirm').setLabel('Confirm').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('timeoff_edit').setLabel('Edit').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('timeoff_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger)
      );

      const sent = await dm.send({ embeds: [embed], components: [row] });

      // store pending request
      const { pendingTimeoff } = require('../state');
      pendingTimeoff.set(member.id, {
        requesterId: member.id,
        dmMessageId: sent.id,
        reason,
        startDate,
        endDate,
        timeoffChannelId
      });
    } catch (dmErr) {
      console.error('timeoff: failed to send DM confirmation', dmErr);
      try {
        await interaction.followUp({ content: 'Could not DM you. Please enable DMs from server members.', ephemeral: true });
      } catch {}
    }
  }
};
