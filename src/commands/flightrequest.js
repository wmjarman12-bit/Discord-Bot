const { SlashCommandBuilder } = require('discord.js');
const { loadJson, saveJson } = require('../utils/dataStore');
const path = require('node:path');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('flightrequest')
    .setDescription('Submit weekly flight proof for staff.')
    .addStringOption((option) =>
      option
        .setName('proof')
        .setDescription('Link or description of your flight proof')
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('notes')
        .setDescription('Optional notes about the flight')
        .setRequired(false)
    ),

  async execute(interaction, { client, dataDir }) {
    const guild = interaction.guild;
    const staffRoleId = process.env.STAFF_ROLE_ID;
    const flightReportChannelId = process.env.FLIGHTREPORT_CHANNEL_ID;

    if (!guild) {
      return interaction.reply({ content: 'This command must be used in a server.', ephemeral: true });
    }

    const member = interaction.member;
    const hasStaffRole = member.roles.cache.has(staffRoleId);
    if (!hasStaffRole) {
      return interaction.reply({ content: 'Only staff may submit weekly flight proof.', ephemeral: true });
    }

    const proof = interaction.options.getString('proof');
    const notes = interaction.options.getString('notes') ?? 'No additional notes provided.';

    const channel = guild.channels.cache.get(flightReportChannelId) ?? (await guild.channels.fetch(flightReportChannelId).catch(() => null));
    if (!channel) {
      return interaction.reply({ content: 'Flight report channel not found. Please check configuration.', ephemeral: true });
    }

    const reportEmbed = {
      title: 'Weekly Flight Proof Submission',
      fields: [
        { name: 'Staff Member', value: `<@${member.id}>`, inline: true },
        { name: 'Proof', value: proof },
        { name: 'Notes', value: notes }
      ],
      color: 0x1d82f5,
      timestamp: new Date().toISOString()
    };

    await channel.send({ embeds: [reportEmbed] });

    const flightDataFile = path.join(dataDir, 'flightSubmissions.json');
    const submissions = loadJson(flightDataFile);
    submissions[member.id] = {
      timestamp: new Date().toISOString(),
      proof,
      notes
    };
    saveJson(flightDataFile, submissions);

    await interaction.reply({ content: 'Your flight proof has been submitted. Thank you!', ephemeral: true });
  }
};