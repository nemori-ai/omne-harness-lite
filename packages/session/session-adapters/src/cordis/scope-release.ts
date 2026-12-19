import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ExecutionEnvironment,
  OwnedRecovery,
  RecoveryAccess,
} from '@omne-harness/execution-environment-contract'
import type { ScopeReleaseDisposition, ScopeReleasePort } from '@omne-harness/session-contract'
import { ScopeReleasePortService } from '@omne-harness/session-cordis-contract/cordis'

type Releasing = Pick<ExecutionEnvironment<unknown>, 'releaseScope'>
type ScopeRef = Parameters<Releasing['releaseScope']>[0]

export type ScopeReleaseInput = Readonly<{
  /** Taken at each release as the maintainer; null while the execution environment is away. */
  environment: () => Releasing | null
  access: RecoveryAccess
}>

const OWNER = 'session-scope-release'

/** Released only when nothing is left: no resource or acquisition still pending, unsupported or behind a provider that cannot answer. */
function dispositionsOf(recovery: OwnedRecovery): readonly ScopeReleaseDisposition[] {
  const parts: ScopeReleaseDisposition[] = []
  if (recovery.pending.length > 0 || recovery.pendingAcquisitions.length > 0) parts.push('pending')
  if (recovery.unsupported.length > 0 || recovery.unsupportedAcquisitions.length > 0)
    parts.push('unsupported')
  if (recovery.unavailable.length > 0) parts.push('unavailable')
  return parts.length === 0 ? ['released'] : parts
}

/** Asks the execution environment to release a scope and reads the answer as the five dispositions of Session. */
export function createScopeRelease(input: ScopeReleaseInput): ScopeReleasePort {
  const dispositions = async (scope: string): Promise<readonly ScopeReleaseDisposition[]> => {
    const environment = input.environment()
    if (environment === null) return ['unavailable']
    const answer = await environment.releaseScope({ ref: scope } as ScopeRef, input.access)
    switch (answer.kind) {
      case 'recovered':
        return dispositionsOf(answer)
      case 'rejected':
        return [answer.reason === 'notAuthorized' ? 'not-authorized' : 'unavailable']
      case 'unknown':
        throw new Error(`the release of ${scope} is not known (${answer.cause})`)
    }
  }
  return {
    release: async ({ task, scope }) => {
      const read = await dispositions(scope)
      const record = JSON.stringify([task, scope])
      const digest = createHash('sha256')
        .update(JSON.stringify([record, read]))
        .digest('hex')
      return {
        dispositions: read,
        source: { owner: OWNER, record, revision: randomUUID(), digest: `sha256:${digest}` },
      }
    },
  }
}

class ScopeReleaseProvider extends ScopeReleasePortService {
  readonly release: ScopeReleasePort['release']
  constructor(ctx: Context, port: ScopeReleasePort) {
    super(ctx)
    this.release = port.release
  }
}

/** Provides `sessionScopeRelease` over the execution environment the assembly hands in, with the recovery access it admitted. */
export function createSessionScopeReleasePlugin(input: ScopeReleaseInput) {
  return {
    name: 'session-scope-release',
    apply(ctx: Context) {
      new ScopeReleaseProvider(ctx, createScopeRelease(input))
    },
  }
}
