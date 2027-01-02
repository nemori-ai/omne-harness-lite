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

const saidOf = (index: number, { ref, role }: NewMember) =>
  `member ${String(index + 1)} "${role.name}" (${ref.kind})`

const notFound = (asking: Asking, what: string, { kind }: ResourceRef, next?: string) => {
  const written = (asking.kinds() ?? []).find(each => each.kind === kind)
  const like = written === undefined ? '' : `, written as ${written.reference}`
  return refused(
    refusal(
      'member-not-found',
      `${what} is not there, or you may not see it`,
      next ?? `name a resource you can see${like}`,
    ),
  )
}

/** A member with the reference it is kept by, in place of the way it was written. */
export async function named<T extends NewMember>(
  asking: Asking,
  member: T,
  index = 0,
): Promise<Outcome<T>> {
  const what = saidOf(index, member)
  const read = await asking.named(member.ref)
  switch (read.state) {
    case 'named':
      return done({ ...member, ref: read.ref })
    case 'not-found':
      return notFound(asking, what, member.ref, read.next)
    case 'basis-unavailable':
      return unavailable(`${what} cannot be checked now: ${read.reason}`)
  }
}

/** The members that are to be added, each with what its kind says of it. Every one must be seen by the asker; the first that is not names itself in the refusal. */
export async function placed<T extends NewMember>(
  asking: Asking,
  members: readonly T[],
): Promise<Outcome<readonly (T & PlacedMember)[]>> {
  const seen: (T & PlacedMember)[] = []
  const kinds = asking.kinds()?.map(each => each.kind)
  for (const [index, written] of members.entries()) {
    const what = saidOf(index, written)
    if (kinds?.includes(written.ref.kind) === false)
      return refused(
        refusal(
          'unknown-kind',
          `${what}: no kind of resource is called "${written.ref.kind}" here`,
          `use one of: ${kinds.join(', ')}; DRB help create shows how each is written`,
        ),
      )
    const read = await named(asking, written, index)
    if (read.kind !== 'done') return read
    const member = read.value
    const { ref } = member
    const resolved = await asking.resolve(ref)
    if (resolved.state === 'basis-unavailable')
      return unavailable(`${what} cannot be checked now: ${resolved.reason}`)
    if (resolved.state === 'not-found') return notFound(asking, what, ref)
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
