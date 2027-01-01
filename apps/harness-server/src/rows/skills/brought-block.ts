import type { Context } from '@deepseek-ai/cordis'
import { access, type Access } from '@omne-harness/legal-identity'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { broughtSkillsTold, type BroughtSkillsTold } from '@omne-harness/skill'
import { runTimeOf } from '../../entry/time.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { hasSelected, turnOfSession } from '../tenant-assets/turn.ts'
import { beforeStepLimitReader } from '../workspace/before-step.ts'
import { inTimeOf, type ConventionsBlockPorts } from '../workspace/conventions-block.ts'
import { stepInstancesOf } from '../workspace/step-instances.ts'
import type { Brought } from './tenant-skills.ts'

export const WORKSPACE_SKILLS_BLOCK = 'session.workspace-skills' as ContextBlockKey

export type TurnScope = Readonly<{ key: string; drb?: string }>
export type BroughtSkills = (
  access: Access<unknown>,
  turn: TurnScope,
) => Promise<Outcome<Brought, 'unknown'>>

export type BroughtBlockPorts = Pick<ConventionsBlockPorts, 'inTime'> &
  Readonly<{
    brought: BroughtSkills
    attached: ReturnType<typeof stepInstancesOf>
    /** Null: it is in none; undefined: it cannot be told now. */
    turn(access: SessionAccess<unknown>): Promise<TurnScope | null | undefined>
  }>

/** Skills are read with one of these: an agent that has neither is not told of what it cannot read. */
const READERS: readonly string[] = ['Skills', 'Tools']
const readsSkills = ({ residents }: Pick<WorkSnapshot, 'residents'>): boolean =>
  (residents ?? []).some(({ capability }) => READERS.includes(capability))

/** More sessions than work at one time. */
const SESSIONS_KEPT = 512

/** The Skills the selected resource of this turn brings, as the turn adopted them: one attached during a run comes with the next. Worked out once for a turn, for a step asks several times. */
export function broughtSkillsBlock(ports: BroughtBlockPorts): SessionContextBlock {
  const kept = new Map<string, Readonly<{ turn: string; told: BroughtSkillsTold | null }>>()
  const keep = (whose: string, turn: string, told: BroughtSkillsTold | null) => {
    kept.delete(whose)
    kept.set(whose, { turn, told })
    for (const oldest of kept.keys()) {
      if (kept.size <= SESSIONS_KEPT) break
      kept.delete(oldest)
    }
  }
  return {
    async read(asked, work) {
      if (!hasSelected(work) || !readsSkills(work)) return null
      const { tenant, session } = asked
      const toldNow = async () => {
        const turn = await ports.turn(asked)
        if (turn === null || turn === undefined) return turn
        const [whose, at] = [JSON.stringify([tenant, session]), JSON.stringify(turn)]
        const known = kept.get(whose)
        if (known?.turn === at) return known.told
        const here = await ports.attached(tenant, session)
        if (here === null) return undefined
        const read = await ports.brought(access(here.principal, tenant), turn)
        if (!('ok' in read)) return undefined
        const told = broughtSkillsTold(read.ok.entries, read.ok.beyond)
        keep(whose, at, told)
        return told
      }
      return ports.inTime(tenant, toldNow())
    },
  }
}

export function broughtSkillsBlockOf(ctx: Context, brought: BroughtSkills): SessionContextBlock {
  const settings = () => ctx.get(tenantIndependentSettingsKey, false)
  return broughtSkillsBlock({
    brought,
    attached: stepInstancesOf(ctx),
    turn: asker => turnOfSession(ctx, asker),
    inTime: inTimeOf(runTimeOf(ctx), beforeStepLimitReader(settings)),
  })
}
