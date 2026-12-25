import {
  markReadonly,
  refusal,
  type NewMember,
  type Outcome,
  type PlacedMember,
  type Refusal,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { done, refused, unavailable } from '../outcome.ts'

/** The members that are to be added, each with what its kind says of it. Every one must be seen by the asker; the first that is not names itself in the refusal. */
export async function placed<T extends NewMember>(
  asking: Asking,
  members: readonly T[],
): Promise<Outcome<readonly (T & PlacedMember)[]>> {
  const seen: (T & PlacedMember)[] = []
  for (const [index, member] of members.entries()) {
    const { ref, role } = member
    const what = `member ${String(index + 1)} "${role.name}" (${ref.kind})`
    const written = (asking.kinds() ?? []).find(each => each.kind === ref.kind)
    if (written === undefined && asking.kinds() !== undefined)
      return refused(
        refusal(
          'unknown-kind',
          `${what}: no kind of resource is called "${ref.kind}" here`,
          `use one of: ${(asking.kinds() ?? []).map(each => each.kind).join(', ')}; DRB help create shows how each is written`,
        ),
      )
    const resolved = await asking.resolve(ref)
    if (resolved.state === 'basis-unavailable')
      return unavailable(`${what} cannot be checked now: ${resolved.reason}`)
    if (resolved.state === 'not-found')
      return refused(
        refusal(
          'member-not-found',
          `${what} is not there, or you may not see it`,
          written === undefined
            ? 'name a resource you can see'
            : `name a resource you can see, written as ${written.reference}`,
        ),
      )
    const bars = resolved.bars === true ? { bars: true as const } : {}
    const directory = asking.kind(ref)?.directory === true
    seen.push(directory ? { ...member, directory: true, ...bars } : member)
  }
  return done(seen)
}

/** Why a member cannot be marked for reading only: its kind does not take the mark beside what it says already. One that cannot be asked now is marked all the same. */
export async function unmarkable(asking: Asking, ref: ResourceRef): Promise<Refusal | null> {
  const resolved = await asking.resolve(markReadonly(ref, true))
  if (resolved.state !== 'not-found') return null
  return refusal(
    'cannot-be-marked',
    'it cannot be for reading only as it is written',
    'attach the same place without what it says beside the mark',
  )
}
