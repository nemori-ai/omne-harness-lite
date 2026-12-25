import { Temporal } from '@js-temporal/polyfill'
import {
  ScheduleControlSchema,
  archiveStandingOf,
  type ScheduleCommand,
  type ScheduleControl,
  type ScheduleDomainError,
  type ScheduleStanding,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import type {
  ManagementDecisionInput,
  ManagementDecision,
  ScheduleRecord,
  QuotaEffect,
} from './types.ts'
import { managementError } from './errors.ts'
import { decisionIdentityMatches } from './identity.ts'
import { createScheduleDefinitionRef, managementValueEqual } from './references.ts'
import {
  patchScheduleDefinition,
  requestedDefinition,
  timeIntent,
  validPatchedDefinition,
} from './definition.ts'
import { authorRef, createManagementRecord, savedDecision } from './records.ts'
import { plannedSubscription } from '../features/subscription.ts'
import { withDueAt } from '../features/stagger.ts'

function rejected(
  input: ManagementDecisionInput,
  code: ScheduleDomainError['code'],
  message: string,
  details: ScheduleDomainError['details'] = {},
): ManagementDecision {
  const error = managementError(input.requestId, code, message, false, details)
  return { kind: 'rejected', error }
}

function definitionFailure(
  input: ManagementDecisionInput,
  revision: number,
  future: boolean,
): ManagementDecision | null {
  const observation = input.definition
  if (observation.kind !== 'resolved')
    return rejected(input, 'dependency_blocked', 'Definition validation is required')
  if (
    !managementValueEqual(
      observation.definition,
      requestedDefinition(input.request, input.current),
    ) ||
    observation.basis.definitionRevision !== revision ||
    observation.complete !== true
  )
    return rejected(input, 'stale_basis', 'Definition observation does not match this revision')
  if (
    observation.next !== null &&
    (!managementValueEqual(observation.next.basis, observation.basis) ||
      Temporal.Instant.compare(observation.next.scheduledAt, observation.referenceExclusive) <= 0)
  )
    return rejected(input, 'stale_basis', 'Candidate does not match its observation')
  if (future && observation.next === null)
    return rejected(input, 'no_future_slot', 'No future occurrence exists')
  if (
    future &&
    observation.next !== null &&
    Temporal.Instant.compare(observation.next.scheduledAt, input.now) <= 0
  )
    return rejected(input, 'stale_basis', 'Candidate is no longer strictly in the future')
  return null
}

function newView(
  input: ManagementDecisionInput,
  control: 'draft' | 'active' | 'paused',
): ScheduleView | null {
  if (input.allocatedId === null || input.definition.kind !== 'resolved') return null
  const author = input.access.authority.authorOnCreate
  const { subscription: asked } = input.request
  const subscription = asked === null ? null : plannedSubscription(asked.plan, input.allocatedId)
  const next =
    input.definition.next === null ? null : withDueAt(input.definition.next, subscription)
  return {
    scheduleId: input.allocatedId,
    owner: input.operation.scope.owner,
    author,
    createdBy: authorRef(author),
    createdAt: input.now,
    definition: input.definition.definition,
    revision: 1,
    definitionRevision: 1,
    stateRevision: 1,
    timeRuleRevision: 1,
    control,
    standing: input.access.currentStanding,
    nextOccurrence: control === 'draft' ? null : next,
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
    subscription,
    archiveConfirmation: null,
    eligibleConsumed: 0,
    acceptedJobCount: 0,
    observedAt: input.now,
  }
}

function decideCreate(input: ManagementDecisionInput): ManagementDecision {
  if (input.request.kind !== 'create') return rejected(input, 'invalid_input', 'Expected create')
  if (input.current !== null) return rejected(input, 'revision_conflict', 'Schedule already exists')
  const failure = definitionFailure(input, 1, input.request.input.initial.kind === 'active')
  if (failure !== null) return failure
  if (input.access.currentStanding.kind === 'terminallyInvalidated')
    return rejected(input, 'invalid_transition', 'Authority is terminally invalidated')
  const view = newView(input, input.request.input.initial.kind)
  const quota = input.quotaObservation.resultingHolding
  if (view === null || quota?.kind !== 'held')
    return rejected(input, 'dependency_blocked', 'New identity and quota reservation are required')
  return savedDecision(
    input,
    { kind: 'insert', next: createManagementRecord(input, view, quota) },
    { kind: 'reserve', owner: view.owner, author: view.author, scheduleId: view.scheduleId },
  )
}

/** A command that changes the definition beyond its label: a schedule a subscription made changes only by changing the subscription. */
function redefines(command: ScheduleCommand): boolean {
  if (command.action === 'update') return command.patch.kind !== 'label'
  return command.action === 'replace' || command.action === 'reviseDraft'
}

const DRAFT: readonly ScheduleControl[] = ['draft']
const LIVE: readonly ScheduleControl[] = ['active', 'paused']
const KEPT: readonly ScheduleControl[] = ScheduleControlSchema.options.filter(
  control => control !== 'discarded',
)
/** The controls each action may be taken in. An archive is confirmed while the schedule is kept at all: one used up or stopped may still owe periods. */
const PERMITTED: Readonly<Record<ScheduleCommand['action'], readonly ScheduleControl[]>> = {
  reviseDraft: DRAFT,
  discard: DRAFT,
  promote: DRAFT,
  pause: LIVE,
  resume: LIVE,
  update: LIVE,
  replace: LIVE,
  stop: [...LIVE, 'stopped'],
  confirmArchive: KEPT,
  withdrawArchiveConfirmation: KEPT,
}
const permittedControl = (action: ScheduleCommand['action'], control: ScheduleControl): boolean =>
  PERMITTED[action].includes(control)

function standingMeaning(standing: ScheduleStanding) {
  return {
    kind: standing.kind,
    generation: standing.generation,
    reasons: standing.reasons,
    authorityEvidence: standing.authorityEvidence.map(
      ({ observedAt: _observedAt, ...evidence }) => evidence,
    ),
  }
}

function observedRecord(input: ManagementDecisionInput, current: ScheduleRecord): ScheduleRecord {
  const observed = input.access.currentStanding
  const standing =
    current.view.standing.kind === 'terminallyInvalidated' ? current.view.standing : observed
  return { ...current, view: { ...current.view, standing } }
}

function finalizeUpdate(
  input: ManagementDecisionInput,
  current: ScheduleRecord,
  candidate: ScheduleRecord,
  quota: QuotaEffect = { kind: 'none' },
): ManagementDecision {
  const before = current.view
  const after = candidate.view
  const definitionChanged = !managementValueEqual(before.definition, after.definition)
  const stateChanged =
    before.control !== after.control ||
    !managementValueEqual(before.archiveConfirmation, after.archiveConfirmation) ||
    !managementValueEqual(standingMeaning(before.standing), standingMeaning(after.standing))
  if (!definitionChanged && !stateChanged)
    return savedDecision(
      input,
      { kind: 'noChange', expectedRevision: before.revision, current },
      { kind: 'none' },
    )
  const definitionRevision = before.definitionRevision + Number(definitionChanged)
  const view: ScheduleView = {
    ...after,
    revision: before.revision + 1,
    definitionRevision,
    timeRuleRevision:
      before.timeRuleRevision +
      Number(!managementValueEqual(timeIntent(before.definition), timeIntent(after.definition))),
    stateRevision: before.stateRevision + Number(stateChanged),
    observedAt: input.now,
  }
  const next: ScheduleRecord = {
    ...candidate,
    adoptedBasis:
      definitionChanged && candidate.adoptedBasis !== null
        ? { ...candidate.adoptedBasis, definitionRevision }
        : candidate.adoptedBasis,
    view: {
      ...view,
      nextOccurrence:
        definitionChanged && view.nextOccurrence !== null
          ? { ...view.nextOccurrence, basis: { ...view.nextOccurrence.basis, definitionRevision } }
          : view.nextOccurrence,
    },
    definitionRef: createScheduleDefinitionRef(view),
  }
  return savedDecision(input, { kind: 'update', expectedRevision: before.revision, next }, quota)
}

function decideExisting(
  input: ManagementDecisionInput,
  current: ScheduleRecord,
): ManagementDecision {
  if (input.request.kind !== 'execute') return rejected(input, 'invalid_input', 'Expected execute')
  const command = input.request.input
  if (command.meta.expectedRevision !== current.view.revision)
    return rejected(input, 'revision_conflict', 'Schedule revision changed', {
      revision: current.view.revision,
    })
  if (
    current.view.subscription !== null &&
    input.request.subscription === null &&
    redefines(command)
  )
    return rejected(
      input,
      'invalid_transition',
      'This is a subscription to a system feature; only its parameters change',
      { feature: current.view.subscription.feature },
    )
  const terminalStanding =
    current.view.standing.kind === 'terminallyInvalidated' ||
    input.access.currentStanding.kind === 'terminallyInvalidated'
  if (
    !permittedControl(command.action, current.view.control) ||
    (terminalStanding && !(command.action === 'stop' && input.access.authority.role === 'owner'))
  )
    return rejected(input, 'invalid_transition', 'Action is not permitted in this state', {
      control: current.view.control,
    })
  const next = observedRecord(input, current)
  const view = next.view
  switch (command.action) {
    case 'update': {
      const definition = patchScheduleDefinition(view.definition, command.patch)
      if (definition === null || !validPatchedDefinition(definition).success)
        return rejected(input, 'invalid_input', 'Patch does not match the work kind')
      return finalizeUpdate(input, current, { ...next, view: { ...view, definition } })
    }
    case 'reviseDraft': {
      const revision =
        view.definitionRevision + Number(!managementValueEqual(view.definition, command.definition))
      const failure = definitionFailure(input, revision, false)
      if (failure !== null) return failure
      if (input.definition.kind !== 'resolved')
        return rejected(input, 'dependency_blocked', 'Definition is unavailable')
      return finalizeUpdate(input, current, {
        ...next,
        adoptedBasis: input.definition.basis,
        view: { ...view, definition: command.definition },
      })
    }
    case 'promote': {
      const failure = definitionFailure(input, view.definitionRevision, true)
      if (failure !== null) return failure
      if (input.definition.kind !== 'resolved')
        return rejected(input, 'dependency_blocked', 'Definition is unavailable')
      return finalizeUpdate(input, current, {
        ...next,
        activationExclusive: input.now,
        adoptedBasis: input.definition.basis,
        view: {
          ...view,
          control: 'active',
          nextOccurrence: input.definition.next,
          promotedBy: input.operation.scope.actor.actorRef,
          promotedAt: input.now,
        },
      })
    }
    case 'pause':
      return finalizeUpdate(input, current, {
        ...next,
        view: { ...view, control: 'paused', nextOccurrence: null },
      })
    case 'resume':
      return finalizeUpdate(input, current, { ...next, view: { ...view, control: 'active' } })
    case 'discard':
    case 'stop': {
      let quota: QuotaEffect = { kind: 'none' }
      let holding = current.quota
      if (holding.kind === 'held') {
        if (input.quotaObservation.resultingHolding?.kind !== 'released')
          return rejected(input, 'dependency_blocked', 'Quota release evidence is required')
        quota = {
          kind: 'release',
          reservationRef: holding.reservationRef,
          scheduleId: view.scheduleId,
        }
        holding = input.quotaObservation.resultingHolding
      }
      return finalizeUpdate(
        input,
        current,
        {
          ...next,
          quota: holding,
          view: {
            ...view,
            control: command.action === 'discard' ? 'discarded' : 'stopped',
            nextOccurrence: null,
            discardedBy:
              command.action === 'discard'
                ? input.operation.scope.actor.actorRef
                : view.discardedBy,
            discardedAt: command.action === 'discard' ? input.now : view.discardedAt,
          },
        },
        quota,
      )
    }
    case 'replace':
      return decideReplace(input, current)
    case 'confirmArchive':
    case 'withdrawArchiveConfirmation':
      return decideArchiveConfirmation(input, current, next, command.action === 'confirmArchive')
  }
}

/** The owner's word on the archive of a schedule an agent made. No one else gives it, and it is of the target the schedule archives into now; a schedule that already ended keeps it, for the periods it still owes. */
function decideArchiveConfirmation(
  input: ManagementDecisionInput,
  current: ScheduleRecord,
  next: ScheduleRecord,
  confirm: boolean,
): ManagementDecision {
  if (input.access.authority.role !== 'owner')
    return rejected(input, 'forbidden', 'Only the owner confirms the archive of a schedule')
  const standing = archiveStandingOf(next.view)
  if (standing.kind === 'not-needed')
    return rejected(input, 'invalid_transition', 'No archive of this schedule waits for its owner')
  const { targetRef } = standing
  const given = { by: input.operation.scope.actor.actorRef, at: input.now, targetRef }
  const kept = standing.kind === 'confirmed' ? next.view.archiveConfirmation : given
  const archiveConfirmation = confirm ? kept : null
  return finalizeUpdate(input, current, { ...next, view: { ...next.view, archiveConfirmation } })
}

export function decideScheduleManagement(input: ManagementDecisionInput): ManagementDecision {
  if (!decisionIdentityMatches(input))
    return rejected(
      input,
      'forbidden',
      'Management identity does not match its authority or record',
    )
  const { subscription } = input.request
  if (
    subscription !== null &&
    (!(input.request.kind === 'create' || input.request.input.action === 'replace') ||
      !managementValueEqual(subscription.plan.definition, requestedDefinition(input.request, null)))
  )
    return rejected(input, 'invalid_input', 'A subscription writes the definition it planned')
  if (input.request.kind === 'create') return decideCreate(input)
  if (input.current === null) return rejected(input, 'not_found', 'Schedule was not found')
  return decideExisting(input, input.current)
}

function decideReplace(
  input: ManagementDecisionInput,
  current: ScheduleRecord,
): ManagementDecision {
  const failure = definitionFailure(input, 1, true)
  if (failure !== null) return failure
  if (current.view.control !== 'active' && current.view.control !== 'paused')
    return rejected(
      input,
      'invalid_transition',
      'Only an active or paused schedule can be replaced',
    )
  const view = newView(input, current.view.control)
  const holding = input.quotaObservation.resultingHolding
  if (
    view === null ||
    view.scheduleId === current.view.scheduleId ||
    holding?.kind !== 'held' ||
    current.quota.kind !== 'held'
  )
    return rejected(
      input,
      'dependency_blocked',
      'Replacement requires a new identity and a quota transfer',
    )
  const successor = createManagementRecord(
    input,
    { ...view, predecessorId: current.view.scheduleId },
    holding,
  )
  const predecessor: ScheduleRecord = {
    ...current,
    quota: {
      kind: 'transferred',
      reservationRef: current.quota.reservationRef,
      successorId: view.scheduleId,
    },
    view: {
      ...current.view,
      control: 'superseded',
      successorId: view.scheduleId,
      revision: current.view.revision + 1,
      stateRevision: current.view.stateRevision + 1,
      nextOccurrence: null,
      observedAt: input.now,
    },
  }
  return savedDecision(
    input,
    { kind: 'replace', expectedRevision: current.view.revision, predecessor, successor },
    {
      kind: 'transfer',
      reservationRef: current.quota.reservationRef,
      predecessorId: current.view.scheduleId,
      successorId: view.scheduleId,
      owner: view.owner,
      author: view.author,
    },
  )
}
