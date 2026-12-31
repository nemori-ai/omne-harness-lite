/** What the bot has to be let do, each asked for by one thing the assistant does. */
export const BOT_SCOPES = [
  'chat:write',
  'channels:read',
  'channels:history',
  'groups:read',
  'groups:history',
  'im:read',
  'im:write',
  'im:history',
  'mpim:read',
  'mpim:history',
  'users:read',
] as const
const EVENTS = [
  'message.channels',
  'message.groups',
  'message.im',
  'message.mpim',
  'channel_left',
  'group_left',
  'member_joined_channel',
] as const

/** The application as Slack makes it: permissions, events and the connection from this machine, all at once. */
export const slackManifest = (name: string) => ({
  display_information: { name },
  features: {
    app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    bot_user: { display_name: name, always_online: false },
  },
  oauth_config: { scopes: { bot: BOT_SCOPES } },
  settings: {
    event_subscriptions: { bot_events: EVENTS },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
})
/** A link on which a person makes the application with one press. */
export const manifestLink = (name: string): string =>
  `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(name)))}`
