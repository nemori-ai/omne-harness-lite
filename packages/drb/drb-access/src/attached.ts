import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import {
  markReadonly,
  type Attached,
  type AttachDone,
  type AttachOperation,
  type Outcome,
  type Refusal,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import type { DrbAttachedBody, DrbProtocol, DrbSeenBody } from '@omne-harness/drb-protocol'
import {
  committing,
  prepare,
  reading,
  recalled,
  refused,
  succeeded,
  type Ready,
} from './handling.ts'
import type { DrbContributionInput } from './handling.ts'
import { attachedOf, refIn, seenIn, tenantTextOf, type WireRef } from './projection.ts'

type Handlers = AccessContribution<DrbProtocol>['operations']
type Changing = Readonly<{
  session: string
  controlId: string
  seen: DrbSeenBody
  way?: 'together' | 'copy'
  frees?: readonly string[]
  what: WireRef
}>

const NOTHING_DONE = { changed: false, along: [], unfinished: [], freed: [], still: [] } as const

async function standsNow(
  { faces, asker }: Ready,
  session: string,
): Promise<DrbAttachedBody | null> {
  const read = await faces.attached.read(asker, session).catch(() => null)
  return read?.kind === 'done' ? attachedOf(read.value) : null
}

/** What is left for the person: another look, or which of the two ways. Any other refusal is one. */
async function notDone(ready: Ready, session: string, refusal: Refusal) {
  const { code, detail = {} } = refusal
  if (code === 'changed-since') {
    const attached = attachedOf(detail['attached'] as unknown as Attached)
    return { outcome: 'conflict', body: { kind: 'changed', attached } } as const
  }
  if (code === 'shared') {
    const sessions = detail['sessions'] as readonly string[]
    const attached = await standsNow(ready, session)
    return { outcome: 'conflict', body: { kind: 'shared', sessions, attached } } as const
  }
  return refused(refusal)
}

async function answered(ready: Ready, session: string, call: () => Promise<Outcome<AttachDone>>) {
  let refusal: Refusal | undefined
  const answer = await committing(
    async () => {
      const outcome = await call()
      if (outcome.kind === 'refused') refusal = outcome.refusal
      return outcome
    },
    ({ stands: _stands, ...done }) => done,
  )
  if (refusal !== undefined) return notDone(ready, session, refusal)
  if ('outcome' in answer) return answer as Exclude<typeof answer, { changed: boolean }>
  return succeeded({ ...answer, attached: await standsNow(ready, session) })
}

function markedIn(what: WireRef, readonly: boolean): ResourceRef {
  const ref = refIn(what)
  return readonly ? markReadonly(ref, true) : ref
}
const NOT_EVERY_PLACE = {
  code: 'places-refused',
  reason: 'not every place can be attached now, so nothing was made',
  next: 'start without those, or once they can be used',
} as const

/** What is attached to a session, and each change of it by a person: the rules are DRB's alone. */
export function attachedHandlers(input: DrbContributionInput) {
  const attached: Handlers['attached'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return reading(
      () => ready.faces.attached.read(ready.asker, body.session),
      now => succeeded({ ...NOTHING_DONE, attached: attachedOf(now) }),
    )
  }
  const change = (ready: Ready, body: Changing, operation: AttachOperation) => {
    const { session, controlId, way, frees } = body
    const given = {
      operation,
      request: controlId,
      seen: seenIn(body.seen),
      ...(frees === undefined ? {} : { frees }),
    }
    return answered(ready, session, () =>
      ready.faces.attached.change(ready.asker, ready.by, session, {
        ...given,
        ...(way === undefined ? {} : { way }),
      }),
    )
  }
  const bringing =
    (kind: 'attach' | 'replace'): Handlers['attach'] =>
    async (call, body) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      return change(ready, body, { kind, what: markedIn(body.what, body.readonly) })
    }
  const onOne =
    (kind: 'detach' | 'make-main'): Handlers['detach'] =>
    async (call, body) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      return change(ready, body, { kind, what: refIn(body.what) })
    }
  const setReadOnly: Handlers['set-read-only'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { what, readonly } = body
    return change(ready, body, { kind: 'set-readonly', what: refIn(what), readonly })
  }
  const forNew: Handlers['for-new-session'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { createCallId: request } = body
    const session = input.sessions.identityOf(tenantTextOf(body.tenant), request)
    const places = body.places.map(each => markedIn(each.what, each.readonly))
    return committing(
      () => ready.faces.attached.forNew(ready.asker, ready.by, session, { places, request }),
      answer =>
        answer.kind === 'nothing-made'
          ? ({ outcome: 'invalid', body: { ...NOT_EVERY_PLACE, places: answer.places } } as const)
          : recalled(answer.kind === 'recalled', { drb: answer.drb }),
    )
  }
  const name: Handlers['name'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { session, controlId, revision, title } = body
    return answered(ready, session, () =>
      ready.faces.attached.adjust(ready.asker, ready.by, session, {
        change: { title },
        revision,
        request: controlId,
      }),
    )
  }
  return {
    attached,
    attach: bringing('attach'),
    detach: onOne('detach'),
    'make-main': onOne('make-main'),
    replace: bringing('replace'),
    'set-read-only': setReadOnly,
    'for-new-session': forNew,
    name,
  }
}
