import type { AccountForm } from '@omne-harness/im-contract'
import { KEYS } from './client.ts'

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
    interactivity: { is_enabled: true },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
})
/** A link on which a person makes the application with one press. */
export const manifestLink = (name: string): string =>
  `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(name)))}`

export const SLACK_FORM: AccountForm = {
  title: 'Slack',
  keys: [
    {
      item: KEYS.app,
      title: '应用级密钥',
      hint: '以 xapp- 开头。「Basic Information」页里建，选 connections:write。',
    },
    {
      item: KEYS.bot,
      title: '机器人密钥',
      hint: '以 xoxb- 开头。把应用装进工作区之后，在「OAuth & Permissions」页里。',
    },
  ],
  steps: [
    { says: '点这个链接建应用：权限、事件和长连接一次配好。', link: manifestLink('助理') },
    { says: '在「Basic Information」页建一把应用级密钥，权限选 connections:write。', link: null },
    {
      says: '在「Install App」页把应用装进工作区，拿到机器人密钥。公司可能要管理员批。',
      link: null,
    },
    { says: '把两把密钥填到资产页，再把助理拉进要用它的频道。', link: null },
  ],
}
