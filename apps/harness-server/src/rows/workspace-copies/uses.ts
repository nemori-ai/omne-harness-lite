import { join } from 'node:path'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId, WorkPort, WorkStanding } from '@omne-harness/session-contract'
import type {
  CopyUses,
  InstanceAt,
  LandingAttempt,
  LandingPermits,
  LineOfWork,
} from '@omne-harness/workspace-contract'
import type { ActionStands } from '../authorization/action-standing.ts'

type Head = Extract<WorkStanding, { kind: 'work' }>
type Reads = Pick<WorkPort, 'standing'>

const standingOf = async (
  lines: Reads,
  tenant: string,
  line: LineOfWork,
): Promise<WorkStanding> => {
  const parsed = tenantCodec.parse(tenant)
  if (!parsed.ok) return { kind: 'none' }
  return lines.standing({ tenant: parsed.value, session: line as string as SessionId })
}

export const copyUsesOf = (lines: Reads): CopyUses => ({
  async isInUse({ tenant, line }) {
    const at = await standingOf(lines, tenant, line)
    if (at.kind === 'none') return false
    if (at.kind !== 'work') return 'unavailable'
    return at.stands === 'running' || at.stands === 'waiting'
  },
})

/** Whether the round that waits for a landing is over: it was stopped, or it failed, and nobody asks again. */
export const attemptIsOver =
  (lines: Reads) =>
  async ({ tenant, line }: LandingAttempt): Promise<boolean> => {
    const at = await standingOf(lines, tenant, line)
    return at.kind === 'none' || (at.kind === 'work' && at.stands !== 'running')
  }

/** A directory that is only read, but for those below it. */
type OnlyRead = Readonly<{ root: string; but: readonly string[] }>

export type PermitPorts = Readonly<{
  lines: Reads
  /** As the session that goes on with the line works there now: what its file tool would be told, and the directories it only reads. */
  writingAs(
    tenant: TenantId,
    head: Head,
  ): Promise<Readonly<{ stands: ActionStands; onlyRead: readonly OnlyRead[] }> | null>
  rootOf(tenant: TenantId, head: Head, source: InstanceAt): Promise<string | null>
  isBelow(root: string, path: string): boolean
}>

const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

/** The two that are asked when an agent writes to the source itself. Nobody is there to be asked, so what a person would be asked is not allowed, but where they let it land before. */
export const landingPermits = (ports: PermitPorts): LandingPermits => ({
  async mayWrite({ tenant, line, source, paths, isLet }) {
    const at = await ports.lines.standing({ tenant, session: line as string as SessionId })
    if (at.kind !== 'work') return unavailable(`the session of ${line}: ${at.kind}`)
    const [writing, root] = await Promise.all([
      ports.writingAs(tenant, at),
      ports.rootOf(tenant, at, source),
    ])
    if (writing === null) return unavailable(`what the session of ${line} may write`)
    if (root === null) return unavailable('where the source is')
    if (writing.stands === 'unavailable') return unavailable('the gate of the file tool')
    const isAskedOf = writing.stands === 'asks' || writing.stands === 'reviews'
    if (writing.stands !== 'allowed' && !(isLet && isAskedOf)) return { kind: 'denied', paths }
    const barred = paths.filter(path => {
      const at = join(root, path)
      return writing.onlyRead.some(
        only => ports.isBelow(only.root, at) && !only.but.some(each => ports.isBelow(each, at)),
      )
    })
    return barred.length === 0 ? { kind: 'allowed' } : { kind: 'denied', paths: barred }
  },
})
