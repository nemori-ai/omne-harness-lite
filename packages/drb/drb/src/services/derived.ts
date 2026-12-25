import {
  admit,
  DRB_KIND,
  refusal,
  standingOf,
  titleOf,
  type Asker,
  type DeriveInput,
  type Drb,
  type NewMember,
  type Outcome,
} from '@omne-harness/drb-contract'
import { done, refused, unread } from '../outcome.ts'
import type { DrbDependencies } from './context.ts'

type Taken = Pick<DeriveInput, 'from' | 'keep' | 'reference'>

/** The members a new DRB takes from the one it derives from: those kept, and that one itself when it is held whole. */
export async function derivedFrom(
  deps: DrbDependencies,
  asker: Asker,
  { from: id, keep, reference }: Taken,
): Promise<Outcome<Readonly<{ from: Drb; members: readonly NewMember[] }>>> {
  const read = await deps.store.get(asker.tenant, id)
  if (read.kind === 'unavailable') return unread(read)
  const admission = admit('derive', standingOf(read.value ?? undefined))
  if (admission.kind === 'refused') return refused(admission.refusal)
  const from = read.value as Drb
  const kept: NewMember[] = []
  for (const { member, ref, role } of keep) {
    const found = from.definition.members.find(each => each.id === member)
    if (found === undefined)
      return refused(
        refusal(
          'unknown-member',
          `no member ${member} in the DRB it derives from`,
          'show lists its members',
        ),
      )
    kept.push({ ref: ref ?? found.ref, role: role ?? found.role })
  }
  if (reference && from.life.state !== 'open')
    return refused(
      refusal(
        'released',
        'a released DRB cannot be held as a member',
        'keep the members you need instead',
      ),
    )
  const role = { name: titleOf(from.definition), purpose: 'what this was derived from' }
  const whole = reference ? [{ ref: { kind: DRB_KIND, identity: from.id }, role }] : []
  return done({ from, members: [...kept, ...whole] })
}
