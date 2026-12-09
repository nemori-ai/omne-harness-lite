import { definePart } from '@omne-harness/shell-contract'

export const sessionLoopPart = definePart({
  name: 'agent.session-loop',
  label: '环',
  summary: '这个会话的环：线路、现在站在哪、走过的路与数',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const agentParts = [sessionLoopPart] as const
