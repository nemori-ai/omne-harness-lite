import { definePart } from '@omne-harness/shell-contract'

const at = (name: string, label: string, summary: string, within: string, when?: string) =>
  definePart({
    name,
    label,
    summary,
    within,
    depths: ['tokens', 'style'],
    ...(when ? { when } : {}),
  })

export const drbPage = at(
  'drb.page',
  'DRB 页',
  '这个租户的 DRB：找、打开、经它做事、交给会话、收场',
  'shell.workspace.page',
)
export const drbList = at('drb.list', 'DRB 列表', '在用的或已释放的 DRB，按词找', 'drb.page')
export const drbListRow = at('drb.list.row', '一份 DRB', '列表里的一行', 'drb.list', '有 DRB 时')
export const drbReading = at(
  'drb.reading',
  'DRB 的详情',
  '一份 DRB 的说明、成员、谁在用与经手记录',
  'drb.page',
  '打开一份之后',
)
export const drbMember = at(
  'drb.member',
  '一样成员',
  '它是什么、此刻能不能用、能做的操作',
  'drb.reading',
  '打开一份之后',
)
export const drbOperation = at(
  'drb.operation',
  '做一个操作',
  '填参数、发出、看结局',
  'drb.member',
  '点了一样成员的一个操作之后',
)
export const drbHand = at(
  'drb.hand',
  '交给会话',
  '选一个会话，让它用这份 DRB',
  'drb.reading',
  '打开一份在用的之后',
)
export const drbRecord = at(
  'drb.record',
  '经手记录',
  '谁在什么时候经它做了什么',
  'drb.reading',
  '打开一份之后',
)
export const drbRefresh = at('drb.refresh', '刷新', '重读列表与打开的那一份', 'drb.page')

export const drbParts = [
  drbPage,
  drbList,
  drbListRow,
  drbReading,
  drbMember,
  drbOperation,
  drbHand,
  drbRecord,
  drbRefresh,
] as const
