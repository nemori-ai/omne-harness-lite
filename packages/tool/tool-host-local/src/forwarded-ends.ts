import type { ContentBlock } from '@omne-harness/content-block'
import { canonicalDigest, type ToolDependencies } from '@omne-harness/tool'
import {
  decodeToolOperationId,
  type Access,
  type ControlRecord,
  type ToolCallId,
  type ToolControl,
  type ToolFailure,
  type ToolOperationId,
} from '@omne-harness/tool-contract'
import type {
  ToolCommands,
  ToolForwardBinding,
  ToolInstanceHost,
} from '@omne-harness/tool-contract/provider'

/** One control of a forwarded call, sent on because the call that forwarded it was ended by it. */
export type ForwardedEnd<P> = Access<P> &
  Readonly<{
    target: Pick<ToolForwardBinding, 'call' | 'admission' | 'request'>
    operation: ToolOperationId
    intent: ToolControl
  }>
/** Answers false when whether the control was taken is not known: it is then sent again. */
export type EndForwarded<P> = (end: ForwardedEnd<P>) => Promise<boolean>

const SENT_ON = 'forwarded-control-'

/** Withdrawn with everything by whoever ended the work it was made for, not by a control of its parent sent on: nobody wants what comes of it. */
export const isDismissed = (controls: readonly ControlRecord[]): boolean =>
  controls.some(
    ({ operation, intent, progress }) =>
      intent.kind === 'withdraw' &&
      intent.reach === 'all' &&
      progress.kind !== 'rejected' &&
      !operation.startsWith(SENT_ON),
  )

/** The same control of the parent is one control of the target, however often it is sent on. */
export function forwardedControl(parent: ToolCallId, control: ToolOperationId): ToolOperationId {
  const digest = canonicalDigest([parent, control]).slice('sha256:'.length)
  const made = decodeToolOperationId(`${SENT_ON}${digest}`)
  if ('failure' in made) throw new TypeError('the control of a forwarded call cannot be named')
  return made.ok
}

/** Not known, not reachable, or refused only while the call is starting: the same control is sent again. */
const isUnsettled = ({ kind }: ToolFailure): boolean =>
  kind === 'commit-unknown' || kind === 'unavailable' || kind === 'unsupported'
const isUnknownCall = (failure: ToolFailure): boolean =>
  failure.kind === 'invalid' && failure.reason === 'unknown-call'

export function createForwardedEnds<P, B extends ContentBlock, E>(
  commands: Pick<ToolCommands<P, B>, 'control'>,
  {
    admissions,
    instances,
  }: Pick<ToolDependencies<P, B, E>, 'admissions'> &
    Readonly<{ instances: Pick<ToolInstanceHost<P>, 'schedule'> }>,
): EndForwarded<P> {
  return async ({ principal, tenant, target, operation, intent }) => {
    const { call, admission, request } = target
    const access = { principal, tenant, call }
    const control = () => commands.control({ ...access, operation, intent })
    let answer = await control()
    // Its place is taken and its admission may still come: admitted here, it ends before it starts.
    if ('failure' in answer && isUnknownCall(answer.failure)) {
      const admitted = await admissions.admit({ ...access, operation: admission, request })
      if ('failure' in admitted) return !isUnsettled(admitted.failure)
      answer = await control()
    }
    if ('failure' in answer) return !isUnsettled(answer.failure)
    await instances.schedule({ tenant, call }).catch(() => undefined)
    return true
  }
}
