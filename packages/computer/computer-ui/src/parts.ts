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

export const computerParts = [computerKeepOut, computerKeepOutRow, computerDenied] as const
