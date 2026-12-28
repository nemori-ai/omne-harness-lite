import { acceptedOrdinary, intakePlace } from './accepted-ordinary.ts'
import { admitInput, intakeAccessVerdictOf } from './decide-intake.ts'
import { entries, invalid, rejected, sessionOrigin } from './decision-support.ts'
import { completeEvidence } from './identity.ts'
import { encodeEntry } from './entries.ts'
import type { SessionIntakeLimits } from './intake.ts'
import { routeInput, type DecideReads, type Decision } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import type { WorkSnapshot } from './values.ts'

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
  const { value } = command.input
  if (value.kind !== 'ordinary') return invalid('value', 'not an ordinary input')
  if (snapshot.pending.includes(value.input))
    return invalid('value.input', 'an input of that identity was already accepted')
  const admitted = admitInput(value, snapshot, { reads, limits }, 'value')
  if ('kind' in admitted) return admitted
  const verdict = intakeAccessVerdictOf(reads)
  if ('kind' in verdict) return verdict
  const place = intakePlace(snapshot, value.afterRun === true)
  return entries(acceptedOrdinary(value, place, admitted.source, verdict))
}
