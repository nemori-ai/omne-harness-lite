import {
  membersReached,
  NO_CONTRIBUTION,
  type Contribution,
  type DrbId,
  type Given,
  type MemberId,
  type Reached,
  type ResourceRef,
  type Role,
  type SelectedMember,
  type Tenant,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'

const CLOSED =
  'the DRB it is in was released, so it gives nothing here; hold it in a DRB that is in use'
export const GONE = 'this DRB is no longer there; take it out of the DRB that holds it'

/** Why a member that gives directories gives none now, as its kind says it. */
async function lackingOf(asking: Asking, ref: ResourceRef): Promise<Given> {
  const now = await asking.availability(ref)
  switch (now.state) {
    case 'missing':
      return { state: 'missing', reason: `${now.condition}; ${now.next}` }
    case 'unavailable':
      return { state: 'unavailable', reason: now.reason }
    case 'basis-unavailable':
      return { state: 'unread', reason: now.reason }
    case 'ready':
      return { state: 'unread', reason: 'it says it is ready and gave no directory' }
  }
}

type Told = Readonly<{ gave: Given; contribution: Contribution }>

async function toldBy(asking: Asking, { member, state }: Reached): Promise<Told> {
  const silent = (gave: Given): Told => ({ gave, contribution: NO_CONTRIBUTION })
  if (state === 'closed') return silent({ state: 'unavailable', reason: CLOSED })
  if (state === 'gone') return silent({ state: 'unread', reason: GONE })
  const contribution = await asking.contributes(member.ref)
  if ('unread' in contribution) return silent({ state: 'unread', reason: contribution.unread })
  if (member.directory === undefined) {
    const nothing = contribution.roots.length + contribution.layer.length === 0
    return { gave: nothing ? { state: 'nothing' } : { state: 'given', roots: [] }, contribution }
  }
  const { roots } = contribution
  if (roots.length > 0) return { gave: { state: 'given', roots }, contribution }
  return { gave: await lackingOf(asking, member.ref), contribution }
}

/** A DRB that is gone keeps the place it had among the directories. */
function selectedMember({ path, member, within, state }: Reached, gave: Given): SelectedMember {
  const { ref, role, directory, bars } = member
  const placed = directory === true || state === 'gone' ? { directory: true as const } : {}
  const kept = bars === true ? { bars } : {}
  return { from: path, within, ref, role, ...placed, ...kept, gave }
}

export type ToldMember = Reached &
  Readonly<{ selected: SelectedMember; contribution: Contribution }>

/** What each member the walk reached gives now, each asked once, in their order. */
export const toldMembers = (
  asking: Asking,
  reached: readonly Reached[],
): Promise<readonly ToldMember[]> =>
  Promise.all(
    reached.map(async each => {
      const { gave, contribution } = await toldBy(asking, each)
      return { ...each, selected: selectedMember(each, gave), contribution }
    }),
  )

export const isPlace = (member: SelectedMember): boolean => member.directory === true

export async function placesUnder(
  asking: Asking,
  tenant: Tenant,
  id: DrbId,
): Promise<readonly SelectedMember[]> {
  const told = await toldMembers(asking, membersReached(tenant, id))
  return told.map(each => each.selected).filter(isPlace)
}

export const directoriesIn = (places: readonly SelectedMember[]): readonly string[] =>
  places
    .flatMap(({ gave }) => (gave.state === 'given' ? gave.roots : []))
    .map(({ directory }) => directory)

/** What a resource that gives directories gives now, whatever it is in. */
export async function gaveByItself(asking: Asking, ref: ResourceRef, role: Role): Promise<Given> {
  const member = { id: 'm1' as MemberId, ref, role, directory: true } as const
  const told = await toldMembers(asking, [{ path: [], member, within: '' as DrbId, state: 'open' }])
  return told[0]!.selected.gave
}
