import type { DriveFailure, SessionFailure } from '@omne-harness/session-contract'
import { OWNERS } from './failures.ts'

export type DrivenFailure = SessionFailure | DriveFailure

const KINDS: Readonly<Record<DrivenFailure['kind'], true>> = {
  limited: true,
  denied: true,
  invalid: true,
  'todo-not-found': true,
  conflict: true,
  changed: true,
  'commit-unknown': true,
  unavailable: true,
  quarantined: true,
  unsupported: true,
  terminal: true,
  'stale-advance': true,
  frozen: true,
  archived: true,
  'no-input': true,
  'run-active': true,
  'not-ready': true,
  'login-required': true,
  'not-found': true,
  'nothing-pending': true,
  cancelled: true,
  busy: true,
  refused: true,
}
type Kind = DrivenFailure['kind']
export const FAILURE_KINDS = Object.keys(KINDS) as unknown as readonly [Kind, ...Kind[]]

/** Who a failure says could not answer. A name outside this list goes out as `other`. */
export const FAILURE_OWNERS = [
  'other',
  ...Object.values(OWNERS),
  'agent',
  'agent-clock',
  'agent-contract',
  'agent-host',
  'clock',
  'context-compaction',
  'session-access',
  'session-ad04',
  'session-ad06',
  'session-delivery',
  'session-history',
  'session-idle-input',
  'session-intake',
  'session-log',
  'session-log-journal',
  '@omne-harness/harness-server',
  '@omne-harness/session-contract',
  '@omne-harness/session-input-sources',
  '@omne-harness/session-provider',
  '@omne-harness/session-storage-sql',
  'apps/harness-server/session-storage',
  'harness.session-permission-write',
  'harness.tenant-governance',
] as const

/** The names the session contract gives its own fields. A path goes out as these words only, so nothing a
 *  person, a model or a file named can be in it. */
const FIELD_NAMES: ReadonlySet<string> = new Set(
  `action admissions advance adopted adoption answer association attempt attemptStarted baton basis batch
  batches binding blocks bounded call candidate caller cause command committedConsequences compaction
  conclusion consequences consumption control controls cover creation declaration definition delivery
  directory disposition emittedThrough end ended entries entry environment evidence execution
  executionEvidence executions expectedRevision fact facts failure frame grant guards handover history
  historyIndex id inherited initial initialModelSelection initialization initiatingAttempt input inputs
  instance intent interpretation interpreted item items key kind limit loop member members message modes
  next note observation offset operation ordered ordinal original originalBatch originalConsumption
  originalHandOver originalOperation originalSE15 originalWaiting other outcome pending
  pendingUnassociatedWaiting permissions policy position predecessor prefix principal producer purpose
  qualification readThrough reason record recorded reference references registered registration rejection
  reminder request residentAdoption result revision rows rule run runStarted scope segment selected
  sequence session snapshot source standing start started state target targets tenant terminal through
  unassociated value verdict version wait waiting watermark workEntryIndex`.split(/\s+/u),
)
const PATH = /^[^\s:]+$/u
const MAX_SEGMENTS = 6
const HIDDEN = '*'

function pathOf(field: string): string {
  return field
    .split('.')
    .slice(0, MAX_SEGMENTS)
    .map(segment => {
      const [name = ''] = segment.split('[')
      return FIELD_NAMES.has(name) ? name : HIDDEN
    })
    .join('.')
}

/** The path a diagnostic starts with, past the owners put before it; none when its words name no known field. */
function pathIn(diagnostic: string): string | undefined {
  return diagnostic
    .split(': ')
    .filter(part => PATH.test(part))
    .map(pathOf)
    .find(path => !path.startsWith(HIDDEN))
}

function fieldOf(failure: DrivenFailure): string | undefined {
  if ('diagnostic' in failure) return pathIn(failure.diagnostic)
  return 'field' in failure && failure.field !== null ? pathOf(failure.field) : undefined
}

export type FailureFacts = Readonly<{
  failure?: DrivenFailure['kind']
  failureOwner?: (typeof FAILURE_OWNERS)[number]
  failureField?: string
}>

/** What of a failure may leave the process: its kind, who could not answer and the path of the field. */
export function failureFacts(failure: DrivenFailure | undefined): FailureFacts {
  if (failure === undefined || !Object.hasOwn(KINDS, failure.kind)) return {}
  const field = fieldOf(failure)
  return {
    failure: failure.kind,
    ...('owner' in failure && {
      failureOwner: FAILURE_OWNERS.find(known => known === failure.owner) ?? 'other',
    }),
    ...(field !== undefined && { failureField: field }),
  }
}
