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

export const browserParts = [browserTabCard, browserSessionTabs] as const
