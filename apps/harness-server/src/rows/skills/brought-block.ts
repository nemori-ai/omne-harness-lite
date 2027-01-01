import type { Context } from '@deepseek-ai/cordis'
import { access, type Access } from '@omne-harness/legal-identity'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { broughtSkillsTold } from '@omne-harness/skill'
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
const READERS: ReadonlySet<string> = new Set(['Skills', 'Tools'])
const readsSkills = ({ residents }: Pick<WorkSnapshot, 'residents'>): boolean =>
  (residents ?? []).some(({ capability }) => READERS.has(capability))

/** The Skills the selected resource of this turn brings, as the turn adopted them: one attached during a run comes with the next. */
export function broughtSkillsBlock(ports: BroughtBlockPorts): SessionContextBlock {
  return {
    async read({ tenant, session }, work) {
      if (!hasSelected(work) || !readsSkills(work)) return null
      const toldNow = async () => {
        const at = await ports.attached(tenant, session)
        if (at === null) return undefined
        const asker = access(at.principal, tenant)
        const turn = await ports.turn({ ...asker, session })
        if (turn === null || turn === undefined) return turn
        const read = await ports.brought(asker, turn)
        return 'ok' in read ? broughtSkillsTold(read.ok.entries, read.ok.beyond) : undefined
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
