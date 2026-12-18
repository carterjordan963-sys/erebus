'use strict';

const { SlashCommandBuilder } = require('discord.js');
const tickets = require('../systems/tickets');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('request')
    .setDescription('Send a ticket closure decision to the customer')
    .addSubcommand((sub) => sub
      .setName('close')
      .setDescription('Ask the customer whether the ticket can be closed')
      .addStringOption((option) => option
        .setName('reason').setDescription('Optional note for the ticket opener').setMaxLength(350))),

  async execute({ interaction }) {
    guard(interaction, 'staff');
    return tickets.requestClosure(interaction, tickets.currentTicket(interaction), 'staff',
      tickets.closureReason(interaction.options.getString('reason')));
  },
};
