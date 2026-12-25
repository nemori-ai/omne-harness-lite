import { scopeOfLayer } from '@omne-harness/assets'
import { list, type Registry } from '@omne-harness/dynamis'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import type { SessionLineId } from '@omne-harness/session-contract'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  type SessionContextBlock,
} from '@omne-harness/session-cordis-contract/cordis'
import type { NamedWork } from '../session-provider/work-port.ts'

type Holder = Pick<PortCaller, 'tenant' | 'plugin'>

/** A session block of a plugin: `from` is the first part of the keys its values are kept under. */
export type KeptBlock = SessionContextBlock & Readonly<{ from: string }>

/** The key a value of a session block is kept under: one for all the sessions of a line of work. */
export const workKey = (from: string, line: SessionLineId): string => `${from}/${line}`

/** The `from` of each session block this plugin has for the tenant now. Undefined: it cannot be read now. */
export function blocksOf(
  registry: Registry | undefined,
  { tenant, plugin }: Holder,
): ReadonlySet<string> | undefined {
  if (registry === undefined) return undefined
  const asker = scopeOfLayer('tenant', tenant)
  const listing = list<Partial<KeptBlock>>(registry, SESSION_CONTEXT_BLOCKS_POINT, null, asker)
  if (listing.kind !== 'read') return undefined
  const placed = [...listing.items.map(({ entry }) => entry), ...listing.conflicts.flat()]
  return new Set(
    placed.flatMap(({ instance, item }) =>
      pluginOfFiber(instance.fiber) === plugin && item.from !== undefined ? [item.from] : [],
    ),
  )
}

export type KeptKey = (caller: Holder, key: string) => Promise<string | undefined>

/** The key the data has for the key a plugin names: one of a session block that names a session is of the work of that session. undefined: whose work it is cannot be read now. */
export function keptKey(
  blocks: (caller: Holder) => ReadonlySet<string> | undefined,
  { lineOf }: Pick<NamedWork, 'lineOf'>,
): KeptKey {
  return async (caller, key) => {
    const cut = key.lastIndexOf('/')
    const session = key.slice(cut + 1)
    if (cut < 1 || session === '') return key
    const from = key.slice(0, cut)
    const placed = blocks(caller)
    if (placed === undefined) return undefined
    if (!placed.has(from)) return key
    const at = await lineOf(caller.tenant, session)
    if (at.kind === 'line') return workKey(from, at.line)
    return at.kind === 'none' ? key : undefined
  }
}
