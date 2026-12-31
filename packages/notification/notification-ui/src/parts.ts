import { definePart } from '@omne-harness/shell-contract'

export const notificationPage = definePart({
  name: 'notification.page',
  label: '通知页',
  summary: '各处发来的通知',
  within: 'shell.workspace.page',
  depths: ['tokens', 'style'],
})

export const notificationPageFilter = definePart({
  name: 'notification.page.filter',
  label: '通知的筛选',
  summary: '只看没了结的，或看全部',
  within: 'notification.page',
  depths: ['tokens', 'style'],
})

export const notificationPageGroup = definePart({
  name: 'notification.page.group',
  label: '一段对话的一块',
  summary: '同一段对话里等你的、还开着的与通知，或不属于哪段对话的',
  within: 'notification.page',
  depths: ['tokens', 'style'],
  when: '有等你的事、还开着的事或通知时',
})

export const notificationRow = definePart({
  name: 'notification.row',
  label: '一条通知',
  summary: '列表里的一条',
  within: 'notification.page.group',
  depths: ['tokens', 'style'],
  when: '有通知时',
})

export const notificationRowTitle = definePart({
  name: 'notification.row.title',
  label: '通知的标题',
  summary: '点一下展开正文',
  within: 'notification.row',
  depths: ['tokens', 'style'],
  when: '有通知时',
})

export const notificationRowPost = definePart({
  name: 'notification.row.post',
  label: 'Agent 写的一条出自哪个会话',
  summary: '不在这一块那段对话里写的，写明是哪个会话，点一下打开；会被新的一份顶替时也写在这里',
  within: 'notification.row',
  depths: ['tokens', 'style'],
  when: '这一条是 agent 在别的会话里写的，或会被顶替',
})

export const notificationRowActions = definePart({
  name: 'notification.row.actions',
  label: '通知的动作',
  summary: '办完、划掉、稍后再提醒、恢复',
  within: 'notification.row',
  depths: ['tokens', 'style'],
  when: '有通知时',
})

export const notificationRowSnooze = definePart({
  name: 'notification.row.snooze',
  label: '稍后再提醒的时刻',
  summary: '按下时钟钮给的几个时刻',
  within: 'notification.row.actions',
  depths: ['tokens', 'style'],
  when: '没了结的通知按下稍后再提醒时',
})

export const notificationRowDetail = definePart({
  name: 'notification.row.detail',
  label: '通知的正文',
  summary: '点开之后的内容',
  within: 'notification.row',
  depths: ['tokens', 'style'],
  when: '点开一条之后',
})

export const notificationPreferencesToggle = definePart({
  name: 'notification.page.preferences-toggle',
  label: '订阅与提醒的开关',
  summary: '打开或收起订阅与提醒',
  within: 'notification.page',
  depths: ['tokens', 'style'],
})

export const notificationPreferences = definePart({
  name: 'notification.preferences',
  label: '订阅与提醒',
  summary: '订什么、怎样提醒、送到哪',
  within: 'notification.page',
  depths: ['tokens', 'style'],
  when: '打开订阅与提醒之后',
})

export const notificationPreferencesTabs = definePart({
  name: 'notification.preferences.tabs',
  label: '订阅与提醒的三格',
  summary: '订阅、提醒、去处',
  within: 'notification.preferences',
  depths: ['tokens', 'style'],
  when: '打开订阅与提醒之后',
})

export const notificationPreferencesTab = definePart({
  name: 'notification.preferences.tabs.tab',
  label: '三格里的一格的名字',
  summary: '点一下看这一格',
  within: 'notification.preferences.tabs',
  depths: ['tokens', 'style'],
  when: '打开订阅与提醒之后',
})

export const notificationPreferencesPane = definePart({
  name: 'notification.preferences.pane',
  label: '三格里的一格',
  summary: '这一格的内容',
  within: 'notification.preferences',
  depths: ['tokens', 'style'],
  when: '打开订阅与提醒之后',
})

export const notificationPreferencesType = definePart({
  name: 'notification.preferences.subscriptions.type',
  label: '订阅里的一类',
  summary: '一类事件来得多强，以及只对一个对象的订阅',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '看订阅这一格时',
})

export const notificationPreferencesSubject = definePart({
  name: 'notification.preferences.subscriptions.subject',
  label: '只对一个对象的订阅',
  summary: '一个对象与它的强度',
  within: 'notification.preferences.subscriptions.type',
  depths: ['tokens', 'style'],
  when: '一类有只对一个对象的订阅时',
})

export const notificationPreferencesMine = definePart({
  name: 'notification.preferences.subscriptions.mine',
  label: '你的一条订阅',
  summary: '范围、强度、期限与谁建的',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '有订阅时',
})

export const notificationPreferencesDestination = definePart({
  name: 'notification.preferences.destinations.row',
  label: '一个去处',
  summary: '渠道、地址、最低强度与是否启用',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '看去处这一格时',
})

export const notificationPreferencesAddDestination = definePart({
  name: 'notification.preferences.destinations.add',
  label: '加一个去处',
  summary: '挑渠道、写地址、定最低强度',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '有可加的渠道时',
})

export const notificationStrategy = definePart({
  name: 'notification.preferences.strategy',
  label: '提醒',
  summary: '自己的注意力策略：批、安静时段、专注、频率上限、再提醒、防抖',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '打开提醒这一格之后',
})

export const notificationStrategyBatch = definePart({
  name: 'notification.preferences.strategy.batch',
  label: '一批',
  summary: '一批的时刻表与提醒上界',
  within: 'notification.preferences.strategy',
  depths: ['tokens', 'style'],
  when: '策略里有批时',
})

export const notificationStrategyQuiet = definePart({
  name: 'notification.preferences.strategy.quiet',
  label: '一个安静时段',
  summary: '周几、从几点到几点、谁能突破',
  within: 'notification.preferences.strategy',
  depths: ['tokens', 'style'],
  when: '策略里有安静时段时',
})

export const notificationCeiling = definePart({
  name: 'notification.preferences.ceiling',
  label: '给 agent 的叫醒上界',
  summary: '挑一个受托 agent，看与改它在一个窗口里至多被叫醒几次',
  within: 'notification.preferences.pane',
  depths: ['tokens', 'style'],
  when: '有会话界面时',
})

export const notificationStanding = definePart({
  name: 'notification.page.standing',
  label: '要你处理',
  summary: '这一块里，来源说现在还开着、要你去办的事',
  within: 'notification.page.group',
  depths: ['tokens', 'style'],
  when: '有还开着的事时',
})

export const notificationStandingRow = definePart({
  name: 'notification.page.standing.row',
  label: '一件还开着的事',
  summary: '事项、来源与它在哪里办',
  within: 'notification.page.standing',
  depths: ['tokens', 'style'],
  when: '有还开着的事时',
})

export const notificationParts = [
  notificationPage,
  notificationPageFilter,
  notificationPageGroup,
  notificationRow,
  notificationRowTitle,
  notificationRowPost,
  notificationRowActions,
  notificationRowSnooze,
  notificationRowDetail,
  notificationStanding,
  notificationStandingRow,
  notificationPreferencesToggle,
  notificationPreferences,
  notificationPreferencesTabs,
  notificationPreferencesTab,
  notificationPreferencesPane,
  notificationPreferencesType,
  notificationPreferencesSubject,
  notificationPreferencesMine,
  notificationPreferencesDestination,
  notificationPreferencesAddDestination,
  notificationStrategy,
  notificationStrategyBatch,
  notificationStrategyQuiet,
  notificationCeiling,
] as const
