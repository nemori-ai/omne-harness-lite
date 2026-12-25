import {
  NO_CONTRIBUTION,
  type Contribution,
  type Given,
  type Reached,
  type ResourceRef,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'

const CLOSED =
  'the DRB it is in was released, so it gives nothing here; hold it in a DRB that is in use'
export const GONE =
  'this DRB is no longer there, and what it gave or kept from being written cannot be told; take it out of the DRB that holds it'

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

/** A DRB that is gone may have given directories, so it keeps the place one would have. */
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
