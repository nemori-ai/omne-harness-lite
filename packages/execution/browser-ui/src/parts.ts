import { definePart } from '@omne-harness/shell-contract'

export const browserTabCard = definePart({
  name: 'browser.tab-card',
  label: '交给你的那一页',
  summary: '卡片上那一页现在的样子、标题与网站，打开或收起它的窗口',
  within: 'human-intervention.paper.card.detail',
  depths: ['tokens', 'style'],
  when: 'agent 把一页交给人时，那张卡打开着',
})

export const browserSessionTabs = definePart({
  name: 'browser.session-tabs',
  label: '会话的浏览器标签',
  summary: '这个会话开着的网页：谁拿着，窗口开没开，打开、收起与还回',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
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
  summary: '每个网站记住的账号：网站、名字、记住的时刻，换密码与删除',
  within: 'browser.page',
  depths: ['tokens', 'style'],
})

export const browserRememberedRow = definePart({
  name: 'browser.page.remembered.row',
  label: '一个记住的账号',
  summary: '一个网站的账号：网站、名字与时刻，换一个密码、删除',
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
  browserSessionTabs,
  browserPage,
  browserRemembered,
  browserRememberedRow,
  browserLoginState,
  browserLoginSite,
] as const
