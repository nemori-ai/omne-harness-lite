import { acceptedOrdinary } from './accepted-ordinary.ts'
import { continuedAnswer } from './continued.ts'
import { declaredEntries } from './declared-entries.ts'
import { admitInput, intakeAccessVerdictOf } from './decide-intake.ts'
import { completeEvidence, entries, invalid, rejected, sessionOrigin } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import { pendingIntakeCount, type SessionIntakeLimits } from './intake.ts'
import { routeInput, type DecideReads, type Decision } from './judgments.ts'
import { loopChoiceProblem, loopSelection } from './loop-selection.ts'
import type { SessionCommand } from './ports.ts'
import type { WorkSnapshot } from './values.ts'

const MEMBER_ONLY = 'only an input of the member may carry a reselection'
// What a Run that handed off still holds goes along when it ends: the input would leave the loop it chose.
const LEAVING = {
  kind: 'unavailable',
  owner: '@omne-harness/session-contract',
  diagnostic: 'the Run that handed this work on is ending; reselect the loop after it',
} as const

type AcceptCommand = Extract<SessionCommand, { kind: 'accept' }>
type AcceptRoute = ReturnType<typeof routeInput>

export function decideAccept(
  snapshot: WorkSnapshot,
  command: AcceptCommand,
  limits: SessionIntakeLimits,
  reads: DecideReads,
): Decision {
  const along = continuedAnswer(snapshot, command.input, reads)
  if (along !== null) return along
  const route = routeInput(snapshot, command.input.value)
  switch (route.kind) {
    case 'rejected':
      return rejectedInput(route.reason)
    case 'card':
    case 'business':
      return acceptRouted(command, reads)
    case 'queue':
      return acceptQueued(snapshot, command, route.destination, { limits, reads })
  }
}

function rejectedInput(reason: Extract<AcceptRoute, { kind: 'rejected' }>['reason']): Decision {
  if (reason === 'archived') return rejected({ kind: 'archived' })
  if (reason === 'frozen') return rejected({ kind: 'frozen', verdict: null })
  return invalid('value', 'the input has no identity or no content')
}

function acceptRouted(command: AcceptCommand, reads: DecideReads): Decision {
  const { value } = command.input
  if (value.kind === 'ordinary') return invalid('value', 'not a routed input')
  if (command.input.reselect !== undefined) return invalid('reselect', MEMBER_ONLY)
  const source = value.kind === 'card-decision' ? value.decision : value.input
  if (!completeEvidence(source) || !completeEvidence(value.destination))
    return invalid('value', 'incomplete route evidence')
  const verdict = intakeAccessVerdictOf(reads)
  if ('kind' in verdict) return verdict
  const routed = encodeEntry(
    {
      kind: 'intake.routed',
      task: {
        kind: 'routed-input',
        originalOperation: command.input.operation,
        value,
        state: 'pending',
      },
      verdict,
    },
    sessionOrigin(source),
  )
  if (value.kind !== 'card-decision') return entries([routed])
  const decision = encodeEntry(
    { kind: 'hitl.decision', value },
    { owner: 'hitl', via: 'intake', source },
  )
  return entries([routed, decision])
}

function acceptQueued(
  snapshot: WorkSnapshot,
  command: AcceptCommand,
  destination: Extract<AcceptRoute, { kind: 'queue' }>['destination'],
  { limits, reads }: Readonly<{ limits: SessionIntakeLimits; reads: DecideReads }>,
): Decision {
  const { value, reselect } = command.input
  if (value.kind !== 'ordinary') return invalid('value', 'not an ordinary input')
  if (snapshot.pending.includes(value.input))
    return invalid('value.input', 'an input of that identity was already accepted')
  const admitted = admitInput(value, pendingIntakeCount(snapshot), { reads, limits }, 'value')
  if ('kind' in admitted) return admitted
  const verdict = intakeAccessVerdictOf(reads)
  if ('kind' in verdict) return verdict
  const run = snapshot.run.kind === 'active' ? snapshot.run.run : null
  if (reselect === undefined)
    return entries(acceptedOrdinary(value, destination, run, admitted.source, verdict))
  if (admitted.source.entry !== 'login') return invalid('reselect', MEMBER_ONLY)
  return acceptReselecting(snapshot, command.input.operation, reselect, [
    value,
    destination,
    run,
    admitted.source,
    verdict,
  ])
}

function acceptReselecting(
  snapshot: WorkSnapshot,
  operation: AcceptCommand['input']['operation'],
  reselect: NonNullable<AcceptCommand['input']['reselect']>,
  [value, destination, run, source, verdict]: Parameters<typeof acceptedOrdinary>,
): Decision {
  if (snapshot.handedOffRun !== undefined) return rejected(LEAVING)
  const choice = { name: reselect.loop, authorization: reselect.authorization }
  const wrong = loopChoiceProblem(snapshot, choice, { choice: 'reselect', name: 'reselect.loop' })
  if (wrong !== null) return invalid(wrong.field, wrong.reason)
  const now = loopSelection(snapshot)
  const reselected =
    now.kind === 'named' && now.name === reselect.loop
      ? []
      : declaredEntries(snapshot, operation, { kind: 'loop', ...choice })
  // A run that started on another loop never takes the input: it waits for that run to end.
  const started = snapshot.run.kind === 'active' ? snapshot.run.loop : undefined
  const held = run !== null && !(started?.kind === 'named' && started.name === reselect.loop)
  const taken = held ? { ...value, afterRun: true as const } : value
  return entries([...reselected, ...acceptedOrdinary(taken, destination, run, source, verdict)])
}
