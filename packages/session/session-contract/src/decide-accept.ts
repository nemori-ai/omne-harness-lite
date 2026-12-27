import { acceptedOrdinary, intakePlace } from './accepted-ordinary.ts'
import { declaredEntries } from './declared-entries.ts'
import { admitInput, intakeAccessVerdictOf } from './decide-intake.ts'
import { entries, invalid, rejected, sessionOrigin } from './decision-support.ts'
import { completeEvidence } from './identity.ts'
import { encodeEntry } from './entries.ts'
import { pendingIntakeCount, type SessionIntakeLimits } from './intake.ts'
import { routeInput, type DecideReads, type Decision, type EncodedEntry } from './judgments.ts'
import { loopChoiceProblem, loopSelection } from './loop-selection.ts'
import type { SessionCommand } from './ports.ts'
import type { WorkSnapshot } from './values.ts'

const MEMBER_ONLY = 'only an input of the member may carry a reselection'

type AcceptCommand = Extract<SessionCommand, { kind: 'accept' }>
type AcceptRoute = ReturnType<typeof routeInput>

export function decideAccept(
  snapshot: WorkSnapshot,
  command: AcceptCommand,
  limits: SessionIntakeLimits,
  reads: DecideReads,
): Decision {
  const route = routeInput(snapshot, command.input.value)
  switch (route.kind) {
    case 'rejected':
      return rejectedInput(route.reason)
    case 'card':
    case 'business':
      return acceptRouted(command, reads)
    case 'queue':
      return acceptQueued(snapshot, command, { limits, reads })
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
  const asked = value.afterRun === true
  const taken = (waits: boolean) =>
    acceptedOrdinary(value, intakePlace(snapshot, waits), admitted.source, verdict)
  if (reselect === undefined) return entries(taken(asked))
  if (admitted.source.entry !== 'login') return invalid('reselect', MEMBER_ONLY)
  return acceptReselecting(snapshot, command.input.operation, reselect, differs =>
    taken(asked || differs),
  )
}

function acceptReselecting(
  snapshot: WorkSnapshot,
  operation: AcceptCommand['input']['operation'],
  reselect: NonNullable<AcceptCommand['input']['reselect']>,
  taken: (differs: boolean) => readonly EncodedEntry[],
): Decision {
  const choice = { name: reselect.loop, authorization: reselect.authorization }
  const wrong = loopChoiceProblem(snapshot, choice, { choice: 'reselect', name: 'reselect.loop' })
  if (wrong !== null) return invalid(wrong.field, wrong.reason)
  const now = loopSelection(snapshot)
  const reselected =
    now.kind === 'named' && now.name === reselect.loop
      ? []
      : declaredEntries(snapshot, operation, { kind: 'loop', ...choice })
  // A run on another loop never takes the input: it waits for that run to end, one that is to go on with the work included.
  const going = snapshot.run.kind === 'active' ? snapshot.run.loop : snapshot.goingOn?.loop
  const same = going?.kind === 'named' && going.name === reselect.loop
  return entries([...reselected, ...taken(!same)])
}
