import type { JsonValue } from '@omne-harness/json-text'
import type { FixedToolRequest, ToolGate } from './definitions.ts'
import type { ToolCapabilityIdentity } from './entry-source.ts'
import type { ToolActionGate } from './gates.ts'
import type {
  Access,
  Adoption,
  CallAccess,
  ConsumerRef,
  ToolCallId,
  ToolOperationId,
  ToolResultVersion,
} from './identity.ts'
import type {
  InvocationAccess,
  ToolInvokeRequest,
  ToolDefiniteFailure,
  ToolInvokeOutcome,
} from './operations.ts'
import type { ReleaseTarget } from './release-detail.ts'
import type { ToolStartRecord } from './ports.ts'
import type { Reply } from './results.ts'

export type ToolForwardedResult<P> = InvocationAccess<P> &
  Readonly<{ consumer: ConsumerRef; result: ToolResultVersion }>
export type ToolForwardParent<P> = CallAccess<P> &
  Readonly<{
    start: Extract<ToolStartRecord, { kind: 'start' }>
    request: FixedToolRequest
  }>
export type ToolForwardIntent = Readonly<{
  name: string
  command: string | null
  arguments: JsonValue
}>
/** The action one tool call really performs: the tool it names, with the command and arguments it runs. */
export type ToolActionTarget = Readonly<{
  name: string
  /** The asset behind the target, when it is not a tool of its own name; permission is found by it. */
  capability?: ToolCapabilityIdentity
  definition: Adoption
  command: string | null
  effectiveArguments: string
  gate: ToolActionGate
  under?: ToolGate
  /** The release target it lands on, or true: its implementer reads that. */
  target?: true | ReleaseTarget
}>
export type ToolCallAction =
  | Readonly<{
      kind: 'own'
      gate: ToolActionGate
      under?: ToolGate
      capability?: ToolCapabilityIdentity
      target?: true | ReleaseTarget
    }>
  | Readonly<{
      kind: 'carried'
      carrier: Readonly<{ name: string; definition: Adoption; gate: ToolActionGate }>
      target: ToolActionTarget
    }>
  | Readonly<{ kind: 'argument-error'; gate: ToolActionGate; field: string; reason: string }>
  | Readonly<{ kind: 'nowhere'; why: string }>
/** Answered before the call is made, for the exact definition the caller judges. */
export interface ToolActionResolution<P> {
  resolve(
    input: Access<P> & Readonly<{ name: string; definition: Adoption; effectiveArguments: string }>,
  ): Reply<ToolCallAction>
}
export type ToolForwardBinding = Readonly<{
  call: ToolCallId
  admission: ToolOperationId
  request: FixedToolRequest
  recovered: boolean
}>
export type ToolForwardSourceOutcome =
  | (Readonly<{ kind: 'bound' }> & ToolForwardBinding)
  | Readonly<{ kind: 'issuance-unknown'; call: ToolCallId; admission: ToolOperationId }>
  | Readonly<{ kind: 'association-unknown' }>
  | Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }>
/** The place a target is registered in was sealed before one took it: the target did not run and never will. */
export type ToolForwardClosed = Readonly<{ kind: 'not-executed' }>
/** What came of the place when its parent stopped waiting. `untold`: nobody is told, or it could not be written now. */
export type ToolForwardLeft = 'told' | 'received' | 'untold' | 'not-executed'
export type ToolForwardOutcome = ToolInvokeOutcome | ToolForwardClosed
export type ToolForwardLookup =
  | Readonly<{ kind: 'bound'; binding: ToolForwardBinding }>
  /** `ended`: the parent settled, so whoever asks may seal the place. */
  | Readonly<{ kind: 'unresolved'; ended: boolean }>
  | ToolForwardClosed
type ForwardingParent<P> = Pick<ToolForwardParent<P>, 'tenant' | 'call'>
/** What a parent tells of its target when it stops waiting. */
type ToolForwardEnding<P> = Readonly<{
  /** It brought its target's result back: what it received for the target may go when it ends. */
  presented?(parent: ForwardingParent<P>): void
  /** Seals the place no target took yet, or marks that the outcome of its target is told instead. */
  leave?(parent: ForwardingParent<P>): Promise<ToolForwardLeft>
  /** It ended without either: the last step of its own delivery does it then. */
  undecided?(parent: ForwardingParent<P>): void
}>
export interface ToolForwardSource<P> extends ToolForwardEnding<P> {
  resolve(
    input: ToolForwardParent<P> &
      Readonly<{ intent: ToolForwardIntent; target: ToolInvokeRequest }>,
  ): Promise<ToolForwardSourceOutcome | ToolForwardClosed>
  lookup(input: InvocationAccess<P>): Reply<ToolForwardLookup>
  /** Whether it is saved there. What the target did with files was told by then. */
  received(given: ToolForwardedResult<P>): Promise<boolean>
}
export interface ToolForwardRuntime<P> extends ToolForwardEnding<P> {
  invoke(
    input: ToolForwardParent<P> &
      Readonly<{ intent: ToolForwardIntent; target: ToolInvokeRequest }>,
  ): Promise<ToolForwardOutcome>
  /** The original call again. The place of a parent that settled with no target in it is sealed on the way. */
  resume(input: InvocationAccess<P>): Promise<ToolForwardOutcome>
  received(given: ToolForwardedResult<P>): Promise<boolean>
}
