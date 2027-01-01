import { createHash } from 'node:crypto'
import { canonicalJson } from '@omne-harness/canonical-json'
import type { Facts, Raised } from '@omne-harness/guardian-contract'
import type { Words } from './ports.ts'

const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex')

/** Fewer of these and what was let through for one thing would count for another. The time is not one: it always moves. */
export const reviewName = (raised: Raised, { line, last }: Words, facts: Facts): string => {
  const { now: _moves, ...still } = facts
  return digest([raised.at.tenant, line, raised.raising, contentOf(raised), still, last])
}
/** The same thing done again is the same, by whichever command it is raised. */
export const contentOf = ({ doing, where }: Raised): string =>
  digest(doing.kind === 'connection' ? ['connection', doing.to] : [doing, where])
