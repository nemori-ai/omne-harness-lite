import type { CapabilityId } from './identity.ts'
import type { AssetStanding } from './management.ts'
import type { PublishContent } from './publishing.ts'

export type ImpactLine = Readonly<{
  mark: '+' | '-' | '~' | '!'
  /** The name of another holding this line is about; null when it is about the one asked. */
  of: string | null
  point: string
  key: string
  id?: string
  title?: string
  pointTitle?: string
  says: string
}>

export type CodeMember = Readonly<{ point: string; key: string; side: 'client' | 'server' }>

export type ChangeImpact = Readonly<{
  of(
    input: Readonly<{
      tenant: string
      capability: CapabilityId
      change: 'publish' | 'enable' | 'disable' | 'remove'
      content?: PublishContent
    }>,
  ): Promise<
    | Readonly<{
        kind: 'changes'
        lines: readonly ImpactLine[]
        loads: string | null
        advice: string | null
        code?: readonly CodeMember[]
      }>
    | Readonly<{ kind: 'unavailable'; reason: string }>
  >
}>

export type PlacedLine = Readonly<{
  point: string
  key: string
  id?: string
  title?: string
  pointTitle?: string
  standing: string
  says: string
  side?: 'client' | 'server'
  code?: boolean
}>
export type RefusedLine = Readonly<{
  at: string
  target: string
  rejection: Readonly<{ at: readonly (string | number)[]; given: string; allows: string }>
}>

export type FailedLine = Readonly<{
  at: string
  moment: 'load' | 'call' | 'return' | 'draw' | 'event' | 'port'
  when: string
  says: string
}>

// refused says it never took effect; failed says it took effect and then something went wrong.
export type ClientLine = Readonly<{
  label: string
  says: string
  refused?: readonly RefusedLine[]
  failed?: readonly FailedLine[]
}>

/** Where a holding is placed now and whether each place is in effect. The assembly adapts this port. */
export type Placement = Readonly<{
  of(input: Readonly<{ tenant: string; capability: CapabilityId }>): Promise<
    | Readonly<{
        kind: 'placed'
        places: readonly PlacedLine[]
        clients: readonly ClientLine[] | null
        advice: string | null
        reaches?: readonly string[]
        /** What went wrong on the server side lately, newest first; absent when the category cannot say. */
        failures?: readonly FailedLine[]
      }>
    | Readonly<{ kind: 'unavailable'; reason: string }>
  >
}>

/** What the owner of a category tells of a change of one of its own, and of where a held one stands. */
export type CategoryEffect = Readonly<{ impact: ChangeImpact; placement: Placement }>

export type HeldEffectPorts = Readonly<{
  point(category: string): string | undefined
  standing(capability: CapabilityId): Promise<AssetStanding | undefined>
  /** The words of the owner on how one is tried: holding one is not always using it. */
  trial(category: string): string | undefined
}>

function stood(standing: AssetStanding): readonly [string, string] {
  if (standing.kind === 'selected') return ['selected', 'of this name, this tenant has this one']
  if (standing.kind === 'unavailable')
    return ['not known', `the ${standing.layer} layer cannot be read now`]
  const { reason, by } = standing
  if (by === 'official')
    return ['not in effect', 'the deployment brings one of this name; this one needs another name']
  return ['not in effect', by === undefined ? reason : `${reason} by ${by}`]
}

/** What the assets tell of a category whose owner tells nothing: one line on its point, as the asset rules stand. */
export function heldEffect(ports: HeldEffectPorts): CategoryEffect {
  const pointless = (category: string) =>
    ({ kind: 'unavailable', reason: `category ${category} has no point now` }) as const
  const tried = ({ category }: CapabilityId) => {
    const trial = ports.trial(category)
    return trial === undefined ? null : `How one of these is used: ${trial}`
  }
  return {
    impact: {
      async of({ capability, change }) {
        const point = ports.point(capability.category)
        if (point === undefined) return pointless(capability.category)
        const going = change === 'disable' || change === 'remove'
        const says = going ? '→ no longer held' : '→ held; of this name, this tenant has this one'
        const line = {
          mark: going ? '-' : '+',
          of: null,
          point,
          key: capability.name,
          says,
        } as const
        return {
          kind: 'changes',
          lines: [line],
          loads: null,
          advice: going ? null : tried(capability),
        }
      },
    },
    placement: {
      async of({ capability }) {
        const point = ports.point(capability.category)
        if (point === undefined) return pointless(capability.category)
        const standing = await ports.standing(capability)
        if (standing === undefined)
          return { kind: 'unavailable', reason: 'how this one stands cannot be read now' }
        const [word, says] = stood(standing)
        const places = [{ point, key: capability.name, standing: word, says }]
        const advice = standing.kind === 'selected' ? tried(capability) : null
        return { kind: 'placed', places, clients: null, advice }
      },
    },
  }
}
