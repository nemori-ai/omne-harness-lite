import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ToolFailure } from '@omne-harness/tool-contract'
import type { ToolAccounts, ToolUsageFact } from '@omne-harness/tool-contract/provider'
import { toolAccountsKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  createSlotReads,
  localityKey,
  pagesOnSlots,
  type Locality,
  type OutcomeRules,
  type SlotAccess,
  type SlotReads,
} from '../../locality/index.ts'

/** The topic each worker answers the tool records of its own slot on. */
export const TOOL_SLOT_READS_TOPIC = 'tool.slot-reads'

const RULES: OutcomeRules<ToolFailure> = {
  absent: () => false,
  passing: failure => failure.kind === 'unavailable' || failure.kind === 'commit-unknown',
  lost: diagnostic => ({ kind: 'unavailable', dependency: 'tool-slot-reads', diagnostic }),
}

const ACCOUNTS_AWAY: ToolFailure = {
  kind: 'unavailable',
  dependency: 'toolAccounts',
  diagnostic: 'not-provided',
}

const held = new WeakMap<Context, { reads: SlotReads<string> | undefined }>()

function heldOf(ctx: Context): { reads: SlotReads<string> | undefined } {
  const known = held.get(ctx.root)
  if (known !== undefined) return known
  const made = { reads: undefined }
  held.set(ctx.root, made)
  return made
}

function localAccounts(ctx: Context): ToolAccounts<unknown>['list'] {
  return input => {
    const accounts = ctx.get(toolAccountsKey, false) as ToolAccounts<unknown> | undefined
    return accounts === undefined
      ? Promise.resolve({ failure: ACCOUNTS_AWAY })
      : accounts.list(input)
  }
}

/** The tool records of this slot answer the other workers; laid by the row that keeps them here. */
export function answerToolSlotReads(ctx: Context): void {
  const slot = heldOf(ctx)
  ctx.inject([localityKey], function toolRecordsSlotReads(child) {
    const locality = child.get(localityKey) as Locality
    const list = localAccounts(child)
    child.effect(() => {
      const reads = createSlotReads({
        locality,
        topic: TOOL_SLOT_READS_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: { accounts: input => list(input as never) },
      })
      slot.reads = reads
      return () => {
        if (slot.reads === reads) slot.reads = undefined
        reads.withdraw()
      }
    }, 'tool-records.slot-reads')
  })
}

/** The tool accounts of a tenant, read from every slot that keeps some. */
export function toolAccountsOnSlots(ctx: Context): ToolAccounts<unknown> {
  const local = localAccounts(ctx)
  return {
    list: input => {
      const tenant = tenantCodec.encode(input.tenant)
      return pagesOnSlots<ToolUsageFact, ToolFailure>(
        { reads: heldOf(ctx).reads, op: 'accounts', rules: RULES },
        input as SlotAccess & typeof input,
        access => local(access as typeof input),
        {
          fingerprint: JSON.stringify([
            tenant.ok ? tenant.value : '',
            input.range,
            input.consumer,
            input.order,
          ]),
          at: fact => Date.parse(fact.start ?? ''),
          badCursor: { kind: 'invalid', field: 'after', reason: 'cursor' },
        },
      )
    },
  }
}
