'use strict';

const { SlashCommandBuilder } = require('discord.js');
const control = require('../systems/control');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('control')
    .setDescription('Open the EREBUS control center')
    .setDefaultMemberPermissions(0),
  async execute({ interaction }) {
    await interaction.reply(await control.open(interaction));
  },
};
