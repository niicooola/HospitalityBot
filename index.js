const { 
    Client, 
    GatewayIntentBits, 
    Partials, 
    ActionRowBuilder, 
    ButtonBuilder, 
    ButtonStyle, 
    EmbedBuilder, 
    PermissionFlagsBits, 
    ChannelType, 
    SlashCommandBuilder, 
    Routes,
    REST
} = require('discord.js');
const mongoose = require('mongoose');
require('dotenv').config();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers
    ],
    partials: [Partials.Channel]
});

const userSchema = new mongoose.Schema({
    userId: String,
    strikes: { type: Number, default: 0 }
});
const User = mongoose.model('User', userSchema);

const ticketSchema = new mongoose.Schema({
    channelId: String,
    targetId: String,
    reporterId: String,
    reason: String,
    active: { type: Boolean, default: true }
});
const Ticket = mongoose.model('Ticket', ticketSchema);

let matchmakingQueue = [];

client.once('ready', async () => {
    console.log(`${client.user.tag} is online`);
    mongoose.connect(process.env.MONGODB_URI).then(() => console.log('MongoDB Connected'));

    const commands = [
        new SlashCommandBuilder()
            .setName('setupmatchmaking')
            .setDescription('Spawns the matchmaking embed button')
            .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
        
        new SlashCommandBuilder()
            .setName('report')
            .setDescription('Report a player for breaking matchmaking rules')
            .addUserOption(option => option.setName('user').setDescription('The user to report').setRequired(true))
            .addStringOption(option => option.setName('reason').setDescription('Reason for report').setRequired(true)),
        
        new SlashCommandBuilder()
            .setName('strike')
            .setDescription('Manage user strikes inside a ticket')
            .addSubcommand(subcommand =>
                subcommand
                    .setName('accept')
                    .setDescription('Accept the report and issue a strike')
                    .addUserOption(option => option.setName('user').setDescription('The user to strike').setRequired(true))
            ),
        
        new SlashCommandBuilder()
            .setName('setnick')
            .setDescription('Change a members nickname')
            .addUserOption(option => option.setName('user').setDescription('The user').setRequired(true))
            .addStringOption(option => option.setName('name').setDescription('The new nickname').setRequired(true))
            .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames),

        new SlashCommandBuilder()
            .setName('ban')
            .setDescription('Ban a user from the server')
            .addUserOption(option => option.setName('user').setDescription('The user to ban').setRequired(true))
            .addStringOption(option => option.setName('reason').setDescription('Reason for ban'))
            .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

        new SlashCommandBuilder()
            .setName('kick')
            .setDescription('Kick a user from the server')
            .addUserOption(option => option.setName('user').setDescription('The user to kick').setRequired(true))
            .addStringOption(option => option.setName('reason').setDescription('Reason for kick'))
            .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),

        new SlashCommandBuilder()
            .setName('timeout')
            .setDescription('Timeout a member')
            .addUserOption(option => option.setName('user').setDescription('The user to timeout').setRequired(true))
            .addIntegerOption(option => option.setName('minutes').setDescription('Duration in minutes').setRequired(true))
            .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

        new SlashCommandBuilder()
            .setName('mute')
            .setDescription('Mute a member in voice channels')
            .addUserOption(option => option.setName('user').setDescription('The user to mute').setRequired(true))
            .setDefaultMemberPermissions(PermissionFlagsBits.MuteMembers),

        new SlashCommandBuilder()
            .setName('warn')
            .setDescription('Warn a user and send them a DM')
            .addUserOption(option => option.setName('user').setDescription('The user to warn').setRequired(true))
            .addStringOption(option => option.setName('reason').setDescription('Reason for the warning').setRequired(true))
            .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    ];

    const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
    try {
        await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
        console.log('Slash commands registered');
    } catch (error) {
        console.error(error);
    }
});

client.on('interactionCreate', async interaction => {
    if (interaction.isChatInputCommand()) {
        const { commandName, options, guild, channel } = interaction;

        if (commandName === 'setupmatchmaking') {
            const embed = new EmbedBuilder()
                .setTitle('🏥 Animal Hospital Matchmaking')
                .setDescription('Click the button below to enter the matchmaking queue for a 4-player shift!')
                .setColor(0x2F3136);

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('join_matchmaking')
                    .setLabel('Find a Shift Squad')
                    .setStyle(ButtonStyle.Primary)
                    .setEmoji('🥼')
            );

            await interaction.reply({ content: 'Matchmaking system deployed.', ephemeral: true });
            await channel.send({ embeds: [embed], components: [row] });
        }

        if (commandName === 'report') {
            const target = options.getUser('user');
            const reason = options.getString('reason');

            const ticketChannel = await guild.channels.create({
                name: `report-${target.username}`,
                type: ChannelType.GuildText,
                permissionOverwrites: [
                    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
                    { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
                    { id: process.env.MOD_ROLE_ID, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
                ]
            });

            await Ticket.create({
                channelId: ticketChannel.id,
                targetId: target.id,
                reporterId: interaction.user.id,
                reason: reason
            });

            const embed = new EmbedBuilder()
                .setTitle('📄 New Matchmaking Report Ticket')
                .setDescription(`**Reporter:** ${interaction.user}\n**Target User:** ${target}\n**Stated Reason:** ${reason}\n\nPlease upload your screenshots or video proof here. Staff will review it shortly.`)
                .setColor(0xE74C3C);

            await ticketChannel.send({ content: `${interaction.user} & <@&${process.env.MOD_ROLE_ID}>`, embeds: [embed] });
            await interaction.reply({ content: `Ticket created: ${ticketChannel}`, ephemeral: true });
        }

        if (commandName === 'strike') {
            const ticket = await Ticket.findOne({ channelId: channel.id, active: true });
            if (!ticket) return interaction.reply({ content: 'This command can only be executed inside an active report ticket channel.', ephemeral: true });

            const sub = options.getSubcommand();
            if (sub === 'accept') {
                const targetUser = options.getUser('user');
                if (targetUser.id !== ticket.targetId) return interaction.reply({ content: 'The user specified does not match the target of this ticket.', ephemeral: true });

                let profile = await User.findOne({ userId: targetUser.id });
                if (!profile) profile = await User.create({ userId: targetUser.id });

                profile.strikes += 1;
                await profile.save();

                await interaction.reply({ content: `Report accepted. ${targetUser} has been given a strike. Total strikes: ${profile.strikes}` });
                
                if (profile.strikes >= 5 && profile.strikes < 10) {
                    await channel.send({ content: `⚠️ ${targetUser} has reached 5 strikes and should be suspended from matchmaking.` });
                } else if (profile.strikes >= 10) {
                    await channel.send({ content: `🚨 ${targetUser} has reached 10 strikes and is permanently banned from matchmaking.` });
                }
            }
        }

        if (commandName === 'setnick') {
            const target = options.getMember('user');
            const nick = options.getString('name');
            await target.setNickname(nick);
            await interaction.reply({ content: `Successfully updated nickname for ${target.user.username}`, ephemeral: true });
        }

        if (commandName === 'ban') {
            const target = options.getMember('user');
            const reason = options.getString('reason') || 'No reason provided';
            await target.ban({ reason });
            await interaction.reply({ content: `Banned ${target.user.username}. Reason: ${reason}` });
        }

        if (commandName === 'kick') {
            const target = options.getMember('user');
            const reason = options.getString('reason') || 'No reason provided';
            await target.kick(reason);
            await interaction.reply({ content: `Kicked ${target.user.username}. Reason: ${reason}` });
        }

        if (commandName === 'timeout') {
            const target = options.getMember('user');
            const mins = options.getInteger('minutes');
            await target.timeout(mins * 60 * 1000);
            await interaction.reply({ content: `Timed out ${target.user.username} for ${mins} minutes.` });
        }

        if (commandName === 'mute') {
            const target = options.getMember('user');
            await target.voice.setMute(true);
            await interaction.reply({ content: `Voice muted ${target.user.username}.` });
        }

        if (commandName === 'warn') {
            const target = options.getUser('user');
            const reason = options.getString('reason');
            try {
                await target.send(`⚠️ You have received a warning in Animal Hospital Fan Server.\nReason: ${reason}`);
            } catch (e) {}
            await interaction.reply({ content: `Warning sent to ${target.username}. Reason: ${reason}` });
        }
    }

    if (interaction.isButton()) {
        if (interaction.customId === 'join_matchmaking') {
            const userId = interaction.user.id;

            if (matchmakingQueue.includes(userId)) {
                matchmakingQueue = matchmakingQueue.filter(id => id !== userId);
                return interaction.reply({ content: 'You left the matchmaking queue.', ephemeral: true });
            }

            matchmakingQueue.push(userId);
            await interaction.reply({ content: 'You joined the matchmaking queue!', ephemeral: true });

            if (matchmakingQueue.length >= 4) {
                const partyIds = matchmakingQueue.splice(0, 4);
                const guild = interaction.guild;

                const vc = await guild.channels.create({
                    name: `🏥 Squad Shift`,
                    type: ChannelType.GuildVoice,
                    userLimit: 4,
                    permissionOverwrites: [
                        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
                        ...partyIds.map(id => ({
                            id: id,
                            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]
                        }))
                    ]
                });

                const notificationChannel = interaction.channel;
                const mentions = partyIds.map(id => `<@${id}>`).join(', ');
                await notificationChannel.send({ content: `🚨 **Match Found!** ${mentions} your temporary shift voice channel has been created: ${vc}` });

                setTimeout(async () => {
                    const fetchedChannel = await guild.channels.fetch(vc.id).catch(() => null);
                    if (fetchedChannel && fetchedChannel.members.size === 0) {
                        await fetchedChannel.delete().catch(() => null);
                    }
                }, 300000);
            }
        }
    }
});

client.on('voiceStateUpdate', async (oldState, newState) => {
    if (oldState.channel && oldState.channel.name.includes('🏥 Squad Shift')) {
        if (oldState.channel.members.size === 0) {
            await oldState.channel.delete().catch(() => null);
        }
    }
});

client.login(process.env.TOKEN);
