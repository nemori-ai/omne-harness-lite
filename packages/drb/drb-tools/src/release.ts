import type { ImpactView, Outcome as DrbOutcome } from '@omne-harness/drb-contract'
import type { ReleaseRow, ToolReleaseDescriber } from '@omne-harness/tool-contract'
import { drbSourceOf, type DrbCallSource } from './port.ts'
import type { DrbArguments } from './protocol.ts'

const ITEMS = 12
const ITEM_LENGTH = 200
const VERBS = { release: '释放', delete: '删除' } as const

const clipped = (value: string) => {
  const points = [...value]
  return points.length <= ITEM_LENGTH ? value : `${points.slice(0, ITEM_LENGTH - 1).join('')}…`
}

/** A set as a row: sorted, so the order the facts were read in does not change the card. */
function listed(label: string, values: readonly string[]): ReleaseRow {
  const sorted = [...new Set(values)].sort().map(clipped)
  if (sorted.length === 0) return { label, value: '没有' }
  if (sorted.length <= ITEMS) return { label, value: sorted }
  const shown = sorted.slice(0, ITEMS - 1)
  return { label, value: [...shown, `还有 ${String(sorted.length - shown.length)} 个`] }
}

const CARRIES =
  '它还在用：删除带上释放的后果，下面这些会话不能再用它，订了它的收到已释放；它的说明与记录也没有了'
const ONLY_ITSELF = '它已释放：只去掉它的说明与记录'

function impactRows(outcome: DrbOutcome<ImpactView> | undefined, basis: string): ReleaseRow[] {
  if (outcome === undefined || outcome.kind !== 'done') {
    const why =
      outcome?.kind === 'refused'
        ? `${outcome.refusal.code}：${outcome.refusal.reason}`
        : outcome?.kind === 'basis-unavailable'
          ? outcome.reason
          : 'DRB 现在答不出'
    return [{ label: '影响', value: clipped(`现在读不到：${why}`) }]
  }
  const { impact, action, open } = outcome.value
  const current = outcome.value.basis === basis
  return [
    ...(action === 'delete' ? [{ label: '后果', value: open ? CARRIES : ONLY_ITSELF }] : []),
    listed('受影响的会话', impact.users),
    listed('订阅者', impact.subscribers),
    listed('打算用它的日程', impact.schedules),
    listed('没收场的操作', impact.unsettled),
    listed('留下的', outcome.value.stays),
    {
      label: '依据',
      value: current ? '与现在的影响一致' : '已过期：影响变了，这次提交会被拒绝并给出新的依据',
    },
  ]
}

/** What one release or delete would end, read now from the DRB the call names, for the person who is asked. */
export const describeClosing: ToolReleaseDescriber<DrbArguments> = async ({
  principal,
  arguments: args,
  signal,
}) => {
  if (args.command !== 'release' && args.command !== 'delete')
    throw new TypeError('only release and delete are described')
  const { drb, basis } = args.params
  const source = drbSourceOf({ signal })
  const services = source?.services()
  const asker = { tenant: source?.tenant as DrbCallSource['tenant'], principal }
  const outcome = await (async () => services?.close.impact(asker, drb, args.command))().catch(
    () => undefined,
  )
  return {
    rows: [
      { label: '要做的', value: `${VERBS[args.command]} DRB` },
      { label: 'DRB', value: drb },
      ...impactRows(outcome, basis),
    ],
  }
}
