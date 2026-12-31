import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, failureWords, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  BackgroundCallState,
  ForwardedCall,
  SessionCallStates,
  SessionFailure,
  SessionId,
} from '@omne-harness/session-contract'
import { SessionCallStatesService } from '@omne-harness/session-cordis-contract/cordis'
import {
  resolveToolInvocationRef,
  type ToolInvocationRef,
  type ToolRuntime,
  type ToolState,
} from '@omne-harness/tool-contract'
import type { SessionCoordinatorPrincipalFailure } from './agent-drive.ts'

const OWNER = 'session-adapters/tool-call-states'
const LAST_PART_BYTES = 1024
const LAST_LINE_CHARS = 160

export type ToolCallControlInput<P> = Readonly<{
  /** The Tool runtime of this moment, or null while it is away. */
  tools(): Pick<ToolRuntime<P, ContentBlock>, 'queries' | 'commands' | 'forwarded'> | null
  principal(
    scope: Readonly<{ tenant: TenantId; session: SessionId }>,
  ): Promise<Outcome<P, SessionCoordinatorPrincipalFailure>>
}>

const unavailable = (diagnostic: string): Outcome<never, SessionFailure> =>
  fail({ kind: 'unavailable', owner: OWNER, diagnostic })

function phaseOf(state: ToolState): BackgroundCallState['phase'] {
  if (state.phase === 'settled') return 'settled'
  return state.phase === 'running' || state.phase === 'suspended' ? 'running' : 'queued'
}

/** The controls that were to end the call and reached it: one out of its reach asked it nothing. */
export const endsAsked = (state: ToolState): ToolState['controls'] =>
  state.controls.filter(
    ({ intent, progress }) =>
      (intent.kind === 'stop' || intent.kind === 'withdraw') && progress.kind !== 'rejected',
  )

function stopOf(state: ToolState): BackgroundCallState['stop'] {
  const control = endsAsked(state).at(-1)
  if (control === undefined) return null
  if (control.progress.kind === 'stopped') return 'stopped'
  return control.progress.kind === 'accepted' ? 'accepted' : 'pending'
}

/** The last line of output text, cut to a bound; blank lines do not count. */
export function lastLineOf(text: string): string | null {
  const line = text
    .split(/\r?\n/u)
    .map(item => item.trim())
    .findLast(item => item !== '')
  if (line === undefined) return null
  const points = [...line]
  return points.length > LAST_LINE_CHARS
    ? `${points.slice(0, LAST_LINE_CHARS - 1).join('')}…`
    : line
}

function stateOf(state: ToolState, lastLine: string | null): BackgroundCallState {
  const { note, openedIn } = state.label
  return {
    phase: phaseOf(state),
    stop: stopOf(state),
    lastLine,
    ...(note === undefined ? {} : { note }),
    ...(openedIn === undefined ? {} : { openedIn }),
  }
}

function labelOf({ label }: ToolState): ForwardedCall['label'] {
  const { intent, tool, command, preview } = label
  return { intent, tool, command, preview }
}

// Reads the state of a call from Tool each time it is asked; Session keeps none of it.
export function createToolCallStates<P>(input: ToolCallControlInput<P>): SessionCallStates {
  return {
    async forwarded({ tenant, session, scope }) {
      const runtime = input.tools()
      if (runtime === null) return unavailable('the Tool runtime is away')
      const principal = await input.principal({ tenant, session })
      if ('failure' in principal) return principal
      const left = await runtime.forwarded?.({ principal: principal.ok, tenant, scope })
      if (left === undefined) return succeed([])
      if ('failure' in left) return unavailable(`Tool answered ${failureWords(left.failure)}`)
      return succeed(
        left.ok.map(({ reference, state }) => ({
          producer: { kind: 'tool', call: reference },
          label: labelOf(state),
          state: stateOf(state, null),
        })),
      )
    },
    async read({ tenant, session, producer }) {
      const resolved = resolveToolInvocationRef(producer.call, tenant)
      if ('failure' in resolved)
        return fail({ kind: 'invalid', field: 'producer.call', reason: 'not a Tool invocation' })
      const runtime = input.tools()
      if (runtime === null) return unavailable('the Tool runtime is away')
      const principal = await input.principal({ tenant, session })
      if ('failure' in principal) return principal
      const access = {
        principal: principal.ok,
        tenant,
        reference: producer.call as ToolInvocationRef,
      }
      const looked = await runtime.queries.lookup(access)
      if ('failure' in looked) return unavailable(`Tool answered ${looked.failure.kind}`)
      if (looked.ok.kind !== 'found') return unavailable('Tool has not accepted the call')
      const output = await runtime.queries.readOutput({
        ...access,
        after: null,
        maxBytes: LAST_PART_BYTES,
      })
      const lastLine =
        'ok' in output && output.ok.kind !== 'none' ? lastLineOf(output.ok.text) : null
      return succeed(stateOf(looked.ok.state, lastLine))
    },
  }
}

class SessionCallStatesProvider extends SessionCallStatesService {
  readonly read: SessionCallStates['read']
  readonly forwarded: SessionCallStates['forwarded']
  constructor(ctx: Context, states: SessionCallStates) {
    super(ctx)
    this.read = states.read
    this.forwarded = states.forwarded
  }
}

export function provideSessionCallStates(ctx: Context, states: SessionCallStates): void {
  new SessionCallStatesProvider(ctx, states)
}
