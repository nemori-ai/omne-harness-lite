import type { Access, Failure, PendingCall, ReceivedEntry } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type * as M from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolCallContact } from '@omne-harness/tool-contract'
import type { AgentDependencies } from './construction.ts'
import { diagnosticOf } from './diagnostic.ts'

type Ports<P> = AgentDependencies<P, ContentBlock>
type ModelPendingCall = Extract<PendingCall, { kind: 'model' }>
type AssociatedToolCall = Extract<PendingCall, { kind: 'tool'; association: 'associated' }>
type Unavailable = Extract<Failure, { kind: 'unavailable' }>

export type MainContact =
  | M.CallContact
  | Readonly<{ kind: 'received' }>
  | Readonly<{ kind: 'journal-failed'; failure: Failure }>
  | Readonly<{ kind: 'model-failed'; failure: M.ModelFailure }>

export async function askModel<P>(
  ports: Pick<Ports<P>, 'models'>,
  access: Access<P>,
  pending: ModelPendingCall,
): Promise<Outcome<M.CallContact, M.ModelFailure>> {
  try {
    return await ports.models.calls.contact({ ...access, reference: pending.reference })
  } catch (error) {
    return fail({
      kind: 'unavailable',
      dependency: 'modelRuntime',
      diagnostic: diagnosticOf(error),
    })
  }
}

export async function contactMainCall<P>(
  ports: Pick<Ports<P>, 'models'>,
  access: Access<P>,
  pending: ModelPendingCall,
  received: () => Promise<Outcome<ReceivedEntry | null, Failure>>,
): Promise<MainContact> {
  const entry = await received()
  if ('failure' in entry) return { kind: 'journal-failed', failure: entry.failure }
  if (entry.ok !== null) return { kind: 'received' }
  const asked = await askModel(ports, access, pending)
  return 'failure' in asked ? { kind: 'model-failed', failure: asked.failure } : asked.ok
}

export function toolDown(diagnostic: string): Unavailable {
  return { kind: 'unavailable', owner: 'toolRuntime', diagnostic }
}

export async function askTool<P>(
  ports: Pick<Ports<P>, 'tools'>,
  access: Access<P>,
  pending: AssociatedToolCall,
): Promise<Outcome<ToolCallContact['kind'], Unavailable>> {
  try {
    const answer = await ports.tools.queries.contact({ ...access, reference: pending.reference })
    return 'failure' in answer
      ? fail(toolDown(`the Tool runtime answered ${answer.failure.kind} to contact`))
      : succeed(answer.ok.kind)
  } catch (error) {
    return fail(toolDown(diagnosticOf(error)))
  }
}
