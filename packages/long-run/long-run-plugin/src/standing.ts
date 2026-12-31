import type { Context } from '@deepseek-ai/cordis'
import type { Told } from '@omne-harness/long-run-contract'
import { longRunTellingKey } from '@omne-harness/long-run-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SupplyAnswer } from '@omne-harness/runtime-context-contract'
import {
  listedWorkContribution,
  type ListedWork,
  type SessionContextBlock,
} from '@omne-harness/session-cordis-contract/cordis'

/** The need the conditions of the tool read: the conversations that have a book. */
export const OPEN_LINES_NEED = 'long-run.open-lines'
export const openLines = (ctx: Context) =>
  listedWorkContribution({
    key: OPEN_LINES_NEED,
    need: OPEN_LINES_NEED,
    purpose: 'The conversations that have a book of what was asked',
    async read(tenant: TenantId): Promise<SupplyAnswer<ListedWork>> {
      const text = tenantCodec.encode(tenant)
      const read = text.ok ? await ctx.get(longRunTellingKey, false)?.lines(text.value) : undefined
      return read?.kind === 'read'
        ? { kind: 'value', value: [...read.value].map(line => ({ line, says: null })) }
        : { kind: 'unavailable' }
    },
  })

/** When a command that names it can be used: data the one who takes the calls judges. */
export const longRunConditions = {
  'long-run-open': {
    when: [{ listed: OPEN_LINES_NEED }],
    says: 'this conversation has no book yet: ask the person for one with LongRun open',
  },
  'long-run-not-open': {
    when: [{ notListed: OPEN_LINES_NEED }],
    says: 'this conversation has a book already: write in it with LongRun record',
  },
} as const

type Block = 'asked' | 'open'
export type Blocks = Readonly<Record<Block, SessionContextBlock>>

/** The two blocks of a conversation that has a book. Both are asked for in one step and made of one read. */
export function longRunBlocks(ctx: Context): Blocks {
  const reading = new Map<string, Promise<Told | null | undefined>>()

  function told(tenant: string, session: string): Promise<Told | null | undefined> {
    const key = JSON.stringify([tenant, session])
    const held = reading.get(key)
    if (held !== undefined) return held
    const read = (async () => {
      const answer = await ctx.get(longRunTellingKey, false)?.told(tenant, session)
      return answer?.kind === 'read' ? answer.value : undefined
    })().finally(() => reading.delete(key))
    reading.set(key, read)
    return read
  }

  const block = (name: Block): SessionContextBlock => ({
    async read(access) {
      const tenant = tenantCodec.encode(access.tenant)
      if (!tenant.ok) return undefined
      const read = await told(tenant.value, access.session)
      return read == null ? read : read[name]
    },
  })
  return { asked: block('asked'), open: block('open') }
}
