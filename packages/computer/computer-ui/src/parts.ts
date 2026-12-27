import { definePart } from '@omne-harness/shell-contract'

export const computerKeepOut = definePart({
  name: 'computer.keep-out',
  label: '不许碰的应用',
  summary: '设置里那张名单：哪些应用 agent 不看也不用，加一个，放开装配给的',
  within: 'assets.setting.control',
  depths: ['tokens', 'style'],
  when: '这台机器上装了看桌面的助手时',
})

export const computerKeepOutRow = definePart({
  name: 'computer.keep-out.row',
  label: '名单上的一个应用',
  summary: '一个应用：名字、谁加的，移出或放开',
  within: 'computer.keep-out',
  depths: ['tokens', 'style'],
})

export const computerDenied = definePart({
  name: 'computer.keep-out.denied',
  label: '始终禁止过的',
  summary: '人在放行卡上选了「始终禁止」的应用与网站，去哪里撤回',
  within: 'computer.keep-out',
  depths: ['tokens', 'style'],
  when: '有选过「始终禁止」的应用时',
})

export const computerWaysOff = definePart({
  name: 'computer.ways-off',
  label: '停用的做法',
  summary: '碰过人的前台、键盘或窗口次序而停用的做法，各在哪个应用，重新启用',
  within: 'computer.keep-out',
  depths: ['tokens', 'style'],
  when: '有停用的做法时',
})

export const computerWindowCard = definePart({
  name: 'computer.window-card',
  label: '交给你的那扇窗',
  summary: '卡片上那扇窗的标题与应用，去看这扇窗',
  within: 'human-intervention.paper.card.detail',
  depths: ['tokens', 'style'],
  when: 'agent 把一扇窗交给人时，那张卡打开着',
})

export const computerSession = definePart({
  name: 'computer.session',
  label: '会话里的电脑',
  summary: '这个会话正在用的窗口，和 agent 手上那一扇的活画面',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const computerWindow = definePart({
  name: 'computer.session.window',
  label: '一扇窗',
  summary: '窗口的名字，在谁手里，派出的 agent 在用时它的名字',
  within: 'computer.session',
  depths: ['tokens', 'style'],
  when: 'agent 用着这台机器上的应用时',
})

export const computerHold = definePart({
  name: 'computer.session.hold',
  label: '在谁手里',
  summary: '这扇窗现在归谁，接管、交还、做不了、熔断、锁住与解锁',
  within: 'computer.session',
  depths: ['tokens', 'style'],
  when: 'agent 用着这台机器上的应用时',
})

export const computerStage = definePart({
  name: 'computer.session.stage',
  label: '窗口的画面',
  summary: '窗口现在的样子，只能看；动手要去那扇窗里',
  within: 'computer.session',
  depths: ['tokens', 'style'],
  when: 'agent 用着这台机器上的应用时',
})

export const computerParts = [
  computerKeepOut,
  computerKeepOutRow,
  computerDenied,
  computerWaysOff,
  computerWindowCard,
  computerSession,
  computerWindow,
  computerHold,
  computerStage,
] as const
