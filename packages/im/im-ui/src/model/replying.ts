import type { HeldPermission, HeldTools, ToolsOpened } from './lent.ts'

const TOOL = 'IM'
const ITEM = 'reply'
const BY_ITSELF = 'auto'
const ASKS = 'ask'

/** Whether the assistant answers by itself in one place, as the settings say it now. `isForAll`: it does so wherever nothing else is said. */
export type Replying = Readonly<{
  key: string
  isOn: boolean
  isForAll: boolean
  isBarred: boolean
  write: HeldPermission['write']
}>

export function replyingAt(held: HeldTools, target: string): Replying | null {
  if (held.kind !== 'read') return null
  const row = held.holdings
    .find(({ name }) => name === TOOL)
    ?.rows.find(({ view }) => view.item === ITEM)
  if (row === undefined || row.view.kind !== 'permission') return null
  const { effective, targets = [] } = row.view
  const isForAll = effective.kind === 'value' && effective.value === BY_ITSELF
  const own = targets.find(each => each.target === target)?.pick
  const isBarred = effective.kind !== 'value'
  return {
    key: row.key,
    isOn: !isBarred && (own === undefined ? isForAll : own === BY_ITSELF),
    isForAll,
    isBarred,
    write: row.write,
  }
}

/** Turned off, nothing of its own is left there unless all others answer by themselves. */
export function letsReply(
  tools: Pick<ToolsOpened, 'set' | 'clear'>,
  { key, isForAll }: Replying,
  target: string,
  isOn: boolean,
): void {
  if (isOn) tools.set(key, BY_ITSELF, target)
  else if (isForAll) tools.set(key, ASKS, target)
  else tools.clear(key, target)
}
