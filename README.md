# Discord Staff Bot
## Quick start

1. Copy `.env.example` to `.env` and edit the values.
2. Install dependencies:

```powershell
npm.cmd install
```

3. Start the bots:

```powershell
npm.cmd start
```

## Environment variables (what to fill)

- `STAFF_DISCORD_TOKEN`: bot token for the staff bot (handles `/timeoff`)
- `MEMBER_DISCORD_TOKEN`: bot token for the member bot (handles `/flightrequest` and reminders)
- `GUILD_ID`: your server ID
- `STAFF_ROLE_ID`: role ID allowed to use `/timeoff`
- `MEMBER_ROLE_ID`: optional role ID to limit weekly reminders
- `TIMEOFF_CHANNEL_ID`: channel ID where timeoff requests will be posted
- `FLIGHTREPORT_CHANNEL_ID`: channel ID where flight submissions will be posted
- `WEEKLY_DM_CRON`: cron schedule for weekly reminders (UTC), default `0 0 * * 0`

Note: To run only the staff bot, set `STAFF_DISCORD_TOKEN` and leave `MEMBER_DISCORD_TOKEN` blank. The member bot and reminders will be skipped.
npm start
```

## Environment variables

- `DISCORD_TOKEN` - your bot token
- `GUILD_ID` - the server where commands should be registered
- `STAFF_ROLE_ID` - role ID for staff members who may use the commands
- `TIMEOFF_CHANNEL_ID` - channel to receive time off requests
- `FLIGHTREPORT_CHANNEL_ID` - channel to receive flight proof submissions
- `WEEKLY_DM_CRON` - cron schedule for weekly reminder DMs (default: `0 0 * * 0`)
 - `STAFF_DISCORD_TOKEN` - bot token for the staff bot (handles `/timeoff`)
 - `MEMBER_DISCORD_TOKEN` - bot token for the member bot (handles `/flightrequest`)
 - `GUILD_ID` - the server where commands should be registered
 - `STAFF_ROLE_ID` - role ID for staff members who may use the timeoff command
 - `MEMBER_ROLE_ID` - optional role ID to restrict weekly reminders to certain members
 - `TIMEOFF_CHANNEL_ID` - channel to receive time off requests
 - `FLIGHTREPORT_CHANNEL_ID` - channel to receive flight proof submissions
 - `WEEKLY_DM_CRON` - cron schedule for weekly reminder DMs (default: `0 0 * * 0`)

## Notes

- The bot registers commands to a single guild for fast development.
- Flight submissions are tracked in `data/flightSubmissions.json`.
- Weekly reminder DMs are sent to staff members who have not submitted a flight request during the week.
