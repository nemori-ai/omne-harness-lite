import type {
  Access,
  AgentExecutionId,
  AgentInstanceId,
  ExecutionStatusSnapshot,
  NestedActionAdmission,
  NestedActionVerdict,
  Reply,
} from '@omne-harness/agent-contract'
import type { DetachedNestedAdmission } from '@omne-harness/agent'
import type { TenantId } from '@omne-harness/legal-identity'

type Asked = Access<unknown> & Readonly<{ execution: AgentExecutionId }>

export type NestedEntryInput = Readonly<{
  /** Reads where the execution is attached after the access check of the host, whichever record it keeps. */
  load(request: Asked): Reply<Pick<ExecutionStatusSnapshot, 'executionAttachment'>>
  /** The entry of the runtime that runs on this host now, when there is one. */
  runtimeOf(tenant: TenantId, instance: AgentInstanceId): NestedActionAdmission<unknown> | undefined
  /** The judge of the positions of a call in the background: no execution has to run for it to answer. */
  detached: DetachedNestedAdmission<unknown>
  record(level: 'error', message: string): void
}>

const ENDED = { kind: 'denied', reason: 'the execution has ended' } as const
const MOVED = { kind: 'moved' } as const

/** AG-32: a nested action is judged by whoever waits on its parent now: the runtime that runs the execution, or the detached judge once the parent is in the background. A caller that still says foreground when no step answers it any more hears that the parent moved. */
export function nestedEntry(input: NestedEntryInput): NestedActionAdmission<unknown> {
  const away = (diagnostic: string) => ({ kind: 'unanswerable', diagnostic }) as const
  type Asked = Parameters<NestedActionAdmission<unknown>['admit']>[0]
  async function routed(request: Asked): Promise<NestedActionVerdict> {
    const { principal, tenant, execution } = request
    const loaded = await input.load({ principal, tenant, execution })
    if ('failure' in loaded) {
      const { kind } = loaded.failure
      if (kind === 'denied')
        return { kind: 'denied', reason: 'the caller may not ask for this execution' }
      return kind === 'terminal' ? ENDED : away(`the execution could not be read: ${kind}`)
    }
    const attachment = loaded.ok.executionAttachment
    const runtime =
      request.relation === 'background'
        ? input.detached
        : attachment === null
          ? undefined
          : input.runtimeOf(tenant, attachment.instance)
    if (runtime === undefined) return away('no runtime here runs this execution')
    try {
      return await runtime.admit(request)
    } catch (error) {
      input.record('error', `a nested action could not be judged: ${String(error)}`)
      return away('the nested action could not be judged')
    }
  }
  return {
    async admit(request) {
      const verdict = await routed(request)
      const unheard = verdict.kind === 'unanswerable' || verdict === ENDED
      if (request.relation === 'background' || !unheard) return verdict
      const moved = await input.detached.holds(request).catch(() => false)
      return moved ? MOVED : verdict
    },
  }
}

/** Resolves once the signal aborts; `release` drops the listener when the wait ends first. */
export function deadlineOf(signal: AbortSignal) {
  let release = () => {}
  const reached = new Promise<'deadline'>(resolve => {
    if (signal.aborted) return resolve('deadline')
    const abort = () => resolve('deadline')
    signal.addEventListener('abort', abort, { once: true })
    release = () => signal.removeEventListener('abort', abort)
  })
  return { reached, release: () => release() }
}
