// Several processes use one grant over one store: each has its own one refresh on its way, so two may send the same refresh material.
import type { GrantFacts, GrantKey } from '@omne-harness/mcp-contract/provider'
import type { Deps } from './deps.ts'
import type { Refreshed } from './use.ts'

const UNKNOWN: Refreshed = { kind: 'unknown' }

const sameWanted = (one: GrantFacts, other: GrantFacts): boolean =>
  JSON.stringify(one.wanted ?? null) === JSON.stringify(other.wanted ?? null)

export type Mine = Pick<GrantFacts, 'expiresAt' | 'minted'> & Partial<Pick<GrantFacts, 'scopes'>>

const SETTLES = 3

/** The tokens are kept already: their facts go over the ones that stand, until a write lands. Nobody could send the
 *  issued token before it was kept, so a new connection asked for meanwhile, unless for other scopes, is undone. */
export async function writeOver(
  deps: Deps,
  key: GrantKey,
  facts: GrantFacts,
  mine: Mine,
): Promise<boolean> {
  let now = facts
  for (let round = 0; round <= SETTLES; round += 1) {
    const next: GrantFacts = { ...now, ...mine, state: 'valid', revision: now.revision + 1 }
    if ('ok' in (await deps.records.write(key, next, now.revision))) return true
    const read = await deps.records.read(key)
    if ('failure' in read || read.ok === 'absent') return false
    now = read.ok
    if (now.state === 'reconnect' && !sameWanted(now, facts)) return false
  }
  return false
}

/** A refusal of refresh material that was replaced since it was read says nothing of the grant: another process
 *  refreshed it. Its token is used once its facts are written; until then this use does not know. */
export async function replacedSince(
  deps: Deps,
  key: GrantKey,
  sent: Readonly<{ facts: GrantFacts; refresh: string }>,
): Promise<Refreshed | undefined> {
  const held = await deps.secrets.read({ kind: 'refresh', key })
  if ('failure' in held) return UNKNOWN
  if (held.ok === sent.refresh) return undefined
  const read = await deps.records.read(key)
  if ('failure' in read) return UNKNOWN
  if (read.ok === 'absent') return { kind: 'gone' }
  if (read.ok.state === 'reconnect') return { kind: 'refused' }
  if (read.ok.revision === sent.facts.revision) return UNKNOWN
  const access = await deps.secrets.read({ kind: 'access', key })
  return 'ok' in access && access.ok !== 'absent'
    ? { kind: 'refreshed', token: access.ok }
    : UNKNOWN
}
