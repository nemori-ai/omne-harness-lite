import type { Context } from '@deepseek-ai/cordis'
import { access, type Access } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceMemberOf } from '@omne-harness/workspace-asset-source'
import { runTimeOf } from '../../entry/time.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { beforeStepLimitReader } from '../workspace/before-step.ts'
import { inTimeOf, type ConventionsBlockPorts } from '../workspace/conventions-block.ts'
import { stepInstancesOf, type StepInstance } from '../workspace/step-instances.ts'
import {
  broughtTold,
  type BroughtBounds,
  type BroughtThing,
  type BroughtTold,
  type BroughtWords,
} from './brought.ts'
import { memberFor } from './selected-turns.ts'
import { hasSelected, turnOfSession, type TurnScope } from './turn.ts'

/** `asset`: where the thing lies, which says of which workspace it is. */
export type BroughtAsset = Readonly<{ name: string; for?: string; asset: string }>
/** The first ones in the order of the layer, and how many there are beyond them. */
export type Brought = Readonly<{ things: readonly BroughtAsset[]; beyond: number }>
export type BroughtRead = (
  access: Access<unknown>,
  turn: TurnScope,
) => Promise<Outcome<Brought, 'unknown'>>

export type BroughtKind<K extends string> = BroughtWords<K> &
  Readonly<{
    bounds: BroughtBounds
    /** They are reached with one of these: an agent that has none is not told of what it cannot reach. */
    readers: readonly string[]
  }>

export type BroughtBlockPorts = Pick<ConventionsBlockPorts, 'inTime'> &
  Readonly<{
    brought: BroughtRead
    attached: ReturnType<typeof stepInstancesOf>
    /** Null: it is in none; undefined: it cannot be told now. */
    turn(access: SessionAccess<unknown>): Promise<TurnScope | null | undefined>
  }>

const reaches = (
  readers: readonly string[],
  { residents }: Pick<WorkSnapshot, 'residents'>,
): boolean => (residents ?? []).some(({ capability }) => readers.includes(capability))

/** Says of which workspace a thing is only where there are several to tell apart. */
function thingsOf(
  things: readonly BroughtAsset[],
  instances: readonly StepInstance[],
): readonly BroughtThing[] {
  const names = new Map(
    instances.map(({ workspace, instance, name }) => [memberFor(workspace, instance), name]),
  )
  return things.map(({ asset, ...thing }) => {
    const from = names.size > 1 ? names.get(workspaceMemberOf(asset) ?? '') : undefined
    return from === undefined ? thing : { ...thing, from }
  })
}

/** Tells one state of a session's selection from another: the run, and what is selected in it. */
function stateOf({ key, selected }: TurnScope): string {
  switch (selected.kind) {
    case 'none':
      return JSON.stringify([key])
    case 'workspace':
      return JSON.stringify([key, selected.instance])
    case 'drb':
      return JSON.stringify([key, selected.drb, selected.revision])
  }
}

/** More sessions than work at one time. */
const SESSIONS_KEPT = 512

/** The things of one kind the selected resource brings, as the session stands now: what is attached in the middle of a run comes with the next step. Worked out once for each such state, for a step asks several times. */
export function broughtBlock<K extends string>(
  kind: BroughtKind<K>,
  ports: BroughtBlockPorts,
): SessionContextBlock {
  const kept = new Map<string, Readonly<{ turn: string; told: BroughtTold<K> | null }>>()
  const keep = (whose: string, turn: string, told: BroughtTold<K> | null) => {
    kept.delete(whose)
    kept.set(whose, { turn, told })
    for (const oldest of kept.keys()) {
      if (kept.size <= SESSIONS_KEPT) break
      kept.delete(oldest)
    }
  }
  return {
    async read(asked, work) {
      if (!hasSelected(work) || !reaches(kind.readers, work)) return null
      const { tenant, session } = asked
      const toldNow = async () => {
        const turn = await ports.turn(asked)
        if (turn === null || turn === undefined) return turn
        const { key, selected } = turn
        const [whose, at] = [JSON.stringify([tenant, session]), stateOf(turn)]
        const known = kept.get(whose)
        if (known?.turn === at) return known.told
        const here = await ports.attached(tenant, session)
        if (here === null) return undefined
        const read = await ports.brought(access(here.principal, tenant), { key, selected })
        if (!('ok' in read)) return undefined
        const things = thingsOf(read.ok.things, here.instances)
        const told = broughtTold(kind, things, read.ok.beyond, kind.bounds)
        keep(whose, at, told)
        return told
      }
      return ports.inTime(tenant, toldNow())
    },
  }
}

export function broughtBlockOf<K extends string>(
  ctx: Context,
  kind: BroughtKind<K>,
  brought: BroughtRead,
): SessionContextBlock {
  const settings = () => ctx.get(tenantIndependentSettingsKey, false)
  return broughtBlock(kind, {
    brought,
    attached: stepInstancesOf(ctx),
    turn: asker => turnOfSession(ctx, asker),
    inTime: inTimeOf(runTimeOf(ctx), beforeStepLimitReader(settings)),
  })
}
