import { definePart } from '@omne-harness/shell-contract'

export const longRunPanel = definePart({
  name: 'long-run.panel',
  label: '长程的一页',
  summary: '还差什么、等你定什么、你说过的话各成了什么',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '这段对话开了长程时',
})

export const longRunNext = definePart({
  name: 'long-run.next',
  label: '新会话开不开长程',
  summary: '只管下一个新会话',
  within: 'session.list',
  depths: ['tokens', 'style'],
})

export const longRunParts = [longRunPanel, longRunNext] as const
