import { definePart } from '@omne-harness/shell-contract'

export const browserTabCard = definePart({
  name: 'browser.tab-card',
  label: '交给你的那一页',
  summary: '卡片上那一页的标题与网站，去看这一页',
  within: 'human-intervention.paper.card.detail',
  depths: ['tokens', 'style'],
  when: 'agent 把一页交给人时，那张卡打开着',
})

export const browserSession = definePart({
  name: 'browser.session',
  label: '会话的浏览器',
  summary: '这个会话开着的网页，和 agent 正在用的那一页的活画面',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const browserTab = definePart({
  name: 'browser.session.tab',
  label: '一个标签',
  summary: '一页的名字，在谁手里，是不是派出的 agent 开的',
  within: 'browser.session',
  depths: ['tokens', 'style'],
  when: '会话开着网页时',
})

export const browserAddress = definePart({
  name: 'browser.session.address',
  label: '地址条',
  summary: '后退、前进、重新加载与网址；接管之后才能用',
  within: 'browser.session',
  depths: ['tokens', 'style'],
  when: '会话开着网页时',
})

export const browserHoldBar = definePart({
  name: 'browser.session.hold',
  label: '在谁手里',
  summary: '这一页现在归谁，接管、交还、做不了、熔断、锁住与解锁',
  within: 'browser.session',
  depths: ['tokens', 'style'],
  when: '会话开着网页时',
})

export const browserStage = definePart({
  name: 'browser.session.stage',
  label: '网页的画面',
  summary: '网页现在的样子，agent 点在哪；接管之后在上面点、滚、打字',
  within: 'browser.session',
  depths: ['tokens', 'style'],
  when: '会话开着网页时',
})

export const browserQuestion = definePart({
  name: 'browser.session.question',
  label: '网页问你的事',
  summary: '确认框、下拉的项、日期、右键能做的事、选文件与存下载',
  within: 'browser.session.stage',
  depths: ['tokens', 'style'],
  when: '你接管的那一页要你回答时',
})

export const browserPage = definePart({
  name: 'browser.page',
  label: '浏览器页',
  summary: '浏览器为这个账户记住的账号，和各网站的登录状态',
  within: 'shell.workspace.page',
  depths: ['tokens', 'style'],
})

export const browserRemembered = definePart({
  name: 'browser.page.remembered',
  label: '记住的账号',
  summary: '每个网站记住的账号：网站、记着哪几样、最近记住的时刻，逐样替换与整组删除',
  within: 'browser.page',
  depths: ['tokens', 'style'],
})

export const browserRememberedRow = definePart({
  name: 'browser.page.remembered.row',
  label: '一个记住的账号',
  summary: '一个网站的账号：网站、记着哪几样与时刻，换用户名、换密码、删除整组',
  within: 'browser.page.remembered',
  depths: ['tokens', 'style'],
  when: '有记住的账号时',
})

export const browserLoginState = definePart({
  name: 'browser.page.login-state',
  label: '登录状态',
  summary: '这个账户的会话共用的登录状态留着哪些网站，清除它',
  within: 'browser.page',
  depths: ['tokens', 'style'],
})

export const browserLoginSite = definePart({
  name: 'browser.page.login-state.site',
  label: '一个留着登录状态的网站',
  summary: '一个网站：名字，与你在上面登录或操作过的时刻',
  within: 'browser.page.login-state',
  depths: ['tokens', 'style'],
  when: '有网站留着登录状态时',
})

export const browserParts = [
  browserTabCard,
  browserSession,
  browserTab,
  browserAddress,
  browserHoldBar,
  browserStage,
  browserQuestion,
  browserPage,
  browserRemembered,
  browserRememberedRow,
  browserLoginState,
  browserLoginSite,
] as const
