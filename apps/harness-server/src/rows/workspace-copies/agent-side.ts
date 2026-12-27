import { access } from '@omne-harness/legal-identity'
import type { CheckpointId, LandingId, LineOfWork, Toward } from '@omne-harness/workspace-contract'
import type { CopiesAnswer, CopiesAsked } from '@omne-harness/workspace-tools'
import {
  at,
  copyOf,
  done,
  filesOf,
  landingLine,
  landingOf,
  refused,
  showCopy,
  showLanding,
  status,
  stepsFor,
  UNAVAILABLE,
  type AgentAsking,
  type AgentSidePorts,
  type Ready,
} from './agent-looks.ts'

const SETTLES_WITHIN_MS = 20_000
const LOOKS_EVERY_MS = 250
const MIB = 1024 * 1024

/** It is done by whoever does the landings, so it is waited for here, and not for ever. */
async function settled(
  ports: Pick<AgentSidePorts, 'now' | 'pause'>,
  ready: Ready,
  landing: LandingId,
  signal: AbortSignal,
) {
  const untilMs = ports.now() + SETTLES_WITHIN_MS
  for (;;) {
    const told = await ready.copies.landed.told(ready.caller, landing)
    if (told.kind !== 'read') return null
    if (told.value.standing.kind !== 'going') return told.value
    if (signal.aborted || ports.now() >= untilMs) return told.value
    await ports.pause(LOOKS_EVERY_MS, signal)
  }
}

async function move(
  ports: Pick<AgentSidePorts, 'now' | 'pause'>,
  ready: Ready,
  { operation, signal }: AgentAsking,
  text: string,
  toward: Toward,
): Promise<CopiesAnswer> {
  const found = await landingOf(ready, text)
  if (found.kind !== 'mine') return found
  const { landing } = found
  const asked = { operation, landing, toward, by: ready.own }
  const moved = await ready.copies.landed.move(ready.caller, asked)
  switch (moved.kind) {
    case 'accepted':
    case 'no-change': {
      const now = await settled(ports, ready, landing, signal)
      return now === null
        ? { kind: 'unknown' }
        : done({
            ...landingLine(ready, now),
            ...(moved.kind === 'no-change' && { was_so: true }),
          })
    }
    case 'going':
    case 'entangled':
    case 'kept-no-more':
    case 'conflict':
      return refused(moved.kind)
    case 'unknown':
    case 'not-permitted':
      return { kind: moved.kind }
    default:
      return UNAVAILABLE
  }
}

async function say(
  { copies, caller, own }: Ready,
  { execution }: AgentAsking,
  kind: 'put-off' | 'unchecked',
  reason: string,
): Promise<CopiesAnswer> {
  if (execution === null) return { kind: 'not-permitted' }
  const said = await copies.say(caller, own, { kind, run: execution, reason })
  if (said === 'no-copy') return refused('no-copy-here')
  if (said === 'unavailable') return { kind: 'unknown' }
  return done({
    noted:
      kind === 'put-off'
        ? 'Nothing of yours lands at the end of this round. It stays in your copy, and lands at the end of a later one.'
        : 'If the check cannot be run at the end of this round, what you changed lands without it, and the record says why.',
  })
}

async function goBack(
  ports: Pick<AgentSidePorts, 'stepsOf'>,
  ready: Ready,
  asking: AgentAsking,
  { copy, to }: Extract<CopiesAsked, { command: 'go_back' }>['params'],
): Promise<CopiesAnswer> {
  const looked = await copyOf(ready, copy)
  if (looked.kind !== 'read') return looked
  // Whoever works in it now would find other files under its hands.
  if (looked.copy.line !== ready.own) return refused('no-such-copy')
  const steps = to === 'last' ? [] : await stepsFor(ports, asking, looked.copy)
  if (steps === 'unavailable') return UNAVAILABLE
  const step = steps.find(each => each.step === to)
  if (to !== 'last' && step === undefined) return refused('no-such-step')
  const back = await ready.copies.goBack(
    ready.caller,
    looked.copy.copy,
    step === undefined
      ? 'before-it-went-back'
      : { checkpoint: step.checkpoint as CheckpointId, base: step.base as CheckpointId },
  )
  switch (back.kind) {
    case 'gone-back':
      return done({
        went_back: 'The files are as they were then. Read a file again before you change it.',
        again: 'to: last puts them back as they were just now.',
      })
    case 'going-back':
      return done({
        going_back:
          'Not every file is as it was then yet: that goes on before your next step. Read a file again before you change it.',
      })
    case 'refused':
      return refused(back.reason)
    case 'unknown':
    case 'not-permitted':
      return back
    case 'unavailable':
      return UNAVAILABLE
  }
}

async function discard(
  ready: Ready,
  { operation }: AgentAsking,
  copy: string,
): Promise<CopiesAnswer> {
  const looked = await copyOf(ready, copy)
  if (looked.kind !== 'read') return looked
  const closed = await ready.copies.discard(ready.caller, looked.copy.copy, operation)
  switch (closed.kind) {
    case 'closed': {
      const { state } = closed.copy
      const { inSource } = closed
      return done({
        discarded: looked.copy.name,
        ...(state.kind === 'closed' && { can_be_brought_back_until: at(state.keptUntilMs) }),
        ...(inSource !== null && inSource.count > 0 && { stays_in_the_source: filesOf(inSource) }),
      })
    }
    case 'refused':
      return refused(closed.reason === 'partly-in-source' ? closed.reason : 'being-written')
    case 'not-permitted':
      return closed
    case 'unavailable':
      return UNAVAILABLE
  }
}

async function bringBack(
  ready: Ready,
  { operation }: AgentAsking,
  copy: string,
): Promise<CopiesAnswer> {
  const looked = await copyOf(ready, copy)
  if (looked.kind !== 'read') return looked
  const back = await ready.copies.bringBack(ready.caller, looked.copy.copy, operation)
  switch (back.kind) {
    case 'open':
    case 'no-change':
      return done({ open: looked.copy.name, directory: looked.copy.directory })
    case 'refused':
      return refused(back.reason)
    case 'too-many':
      return refused('too-many', String(back.most))
    case 'no-room':
      return refused('no-room', `${String(Math.ceil(back.missingBytes / MIB))} MiB`)
    case 'unavailable':
      return UNAVAILABLE
    case 'conflict':
      return refused('conflict')
    case 'not-permitted':
    case 'unknown':
      return { kind: back.kind }
  }
}

export function createAgentSide(ports: AgentSidePorts) {
  return async (asking: AgentAsking, asked: CopiesAsked): Promise<CopiesAnswer> => {
    const copies = ports.copies()
    const { principal, tenant, session } = asking
    const dispatched = await ports.dispatchedBy(tenant, session)
    if (copies === undefined || dispatched === 'unavailable') return UNAVAILABLE
    const own = session as LineOfWork
    const ready: Ready = {
      copies,
      caller: access(principal, tenant),
      own,
      mine: new Set([own, ...dispatched]),
    }
    switch (asked.command) {
      case 'status':
        return status(ready)
      case 'show':
        return asked.params.copy === undefined
          ? showLanding(ready, asked.params.landing!)
          : showCopy(ports, ready, asking, asked.params.copy)
      case 'put_off':
        return say(ready, asking, 'put-off', asked.params.reason)
      case 'land_unchecked':
        return say(ready, asking, 'unchecked', asked.params.reason)
      case 'undo':
        return move(ports, ready, asking, asked.params.landing, 'out')
      case 'redo':
        return move(ports, ready, asking, asked.params.landing, 'in')
      case 'go_back':
        return goBack(ports, ready, asking, asked.params)
      case 'discard':
        return discard(ready, asking, asked.params.copy)
      case 'bring_back':
        return bringBack(ready, asking, asked.params.copy)
    }
  }
}
export type AgentSide = ReturnType<typeof createAgentSide>
