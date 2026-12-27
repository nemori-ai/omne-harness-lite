import type { Context } from '@deepseek-ai/cordis'
import { readStepNotes, type StepNotesRead } from '@omne-harness/session-adapters/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'

/** What was noted before each step of a round, for the rows that may not read the storage themselves. Null: it cannot be read now. */
type StepNotesHolder = {
  read: ((target: Parameters<typeof readStepNotes>[1]) => Promise<StepNotesRead>) | null
}

const holders = new WeakMap<Context, StepNotesHolder>()

export function stepNotesHolder(ctx: Context): StepNotesHolder {
  const known = holders.get(ctx.root) ?? { read: null }
  holders.set(ctx.root, known)
  return known
}

export function lendStepNotes(ctx: Context): void {
  const holder = stepNotesHolder(ctx)
  const source = {
    storage: ctx[storageKey],
    tenantDomainLookup: ctx[tenantDomainLookupKey],
    sessionDomainLookup: ctx[sessionDomainLookupKey],
  }
  const read: StepNotesHolder['read'] = target => readStepNotes(source, target)
  holder.read = read
  ctx.effect(
    () => () => {
      if (holder.read === read) holder.read = null
    },
    'session-conditions.step-notes',
  )
}
