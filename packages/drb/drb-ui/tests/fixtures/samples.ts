export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
export const at = '2026-11-30T10:01:00Z'
export const person = { kind: 'person', principal: 'p1' }
export const agent = { kind: 'agent', principal: 'p1', consumer: 'session-1' }

const member = (id: string, name: string, identity: string) => ({
  id,
  ref: { kind: 'workspace', identity },
  role: { name, purpose: `the ${name}` },
})
export const MEMBERS = [member('m1', 'drafts', '/drafts'), member('m2', 'archive', '/offline/x')]

export const drb = (
  id: string,
  title: string,
  life: object = { state: 'open', sleep: 'awake' },
) => ({
  id,
  definition: {
    revision: 2,
    title,
    purpose: '春季活动的海报',
    scope: '今年春天',
    members: MEMBERS,
    sleep: { kind: 'never', reason: '' },
  },
  minted: 2,
  createdBy: agent,
  derivedFrom: null,
  life,
  createdAt: at,
  updatedAt: at,
})
export const SPRING = drb('drb_00000001', 'Spring')
export const NAPPING = drb('drb_00000002', 'Nap', { state: 'open', sleep: 'sleeping' })
export const RELEASED = drb('drb_00000003', 'Old', { state: 'released', at, by: person })

const WRITE = {
  name: 'write',
  summary: '在草稿箱里写一份',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string', description: '相对草稿箱的路径' } },
    required: ['path'],
  },
  effect: 'internal',
  conditions: [],
}
export const SEND = { ...WRITE, name: 'send', summary: '发出去', effect: 'external' }

export const VIEW = {
  drb: SPRING,
  standing: 'awake',
  members: [
    {
      member: MEMBERS[0],
      resolved: { state: 'found', title: '/drafts', describe: '一个目录' },
      availability: { state: 'ready' },
      operations: { state: 'supported', list: [WRITE, SEND] },
      changes: { state: 'query-only', how: '再读一次' },
    },
    {
      member: MEMBERS[1],
      resolved: { state: 'found', title: '/offline/x', describe: '一个目录' },
      availability: { state: 'unavailable', reason: '磁盘不在' },
      operations: { state: 'unsupported', reason: '只读' },
      changes: { state: 'unsupported', reason: '不能订' },
    },
  ],
  aggregate: { ready: 1, notReady: 1, unknown: 0 },
  users: { kind: 'read', value: [{ ref: 'session-7', idleSince: null }] },
  subscribers: { kind: 'unavailable', reason: '通知暂时不在' },
  recent: [{ seq: 1, at, by: agent, what: { kind: 'created', revision: 1 } }],
  pending: [],
}
export const RELEASED_VIEW = {
  ...VIEW,
  drb: RELEASED,
  standing: 'released',
  members: null,
  aggregate: null,
}
export const IMPACT = {
  action: 'release',
  impact: {
    users: ['session-7'],
    subscribers: ['session-8'],
    schedules: [],
    unsettled: ['call-3'],
  },
  basis: 'basis-1',
  stays: ['成员指向的目录与里面的文件'],
  seenSeq: 1,
  calls: ['call-3'],
}
export const refusal = (code: string, reason: string, next: string) => ({ code, reason, next })
