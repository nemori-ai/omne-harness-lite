import {
  createInputSourceRegistry,
  decide,
  inputSourceName,
  pendingAcceptances,
  prepareEntriesTerms,
  prepareIntakeTerms,
  prepareLogTerms,
  withIntakeTerms,
  type DerivedInputKind,
  type GuardCommand,
  type Decision,
  type InputSourceDeclaration,
  type IntakeTerms,
  type SessionCommand,
  type SessionDerivedInputs,
} from '@omne-harness/session-contract'
import { fail } from '@omne-harness/operation-result'
import {
  provenanceOf,
  reachOf,
  unreadable,
  type JournalSessionReads,
} from '../journal/session-reads.ts'
import type { SessionState } from './root.ts'

const COMPONENT = 'session-testing'
const SYSTEM = { subject: 'system', component: COMPONENT, screened: false } as const
const source = (
  name: string,
  label: string,
  accepts: InputSourceDeclaration['accepts'],
  wake: InputSourceDeclaration['wake'],
): InputSourceDeclaration => ({ name: inputSourceName(name), label, accepts, wake })

/** The same declarations as the testing sources of session-contract; a test holds them equal. */
const DOUBLE_SOURCES: readonly InputSourceDeclaration[] = [
  source('test.person', 'Test person', { subject: 'member' }, 'always'),
  source('test.system', 'Test system', SYSTEM, 'always'),
  source('test.quiet', 'Test quiet system', SYSTEM, 'never'),
  source('test.background-outcome', 'Background outcome', SYSTEM, 'as-requested'),
  source('test.background-stop', 'Background stop', SYSTEM, 'never'),
  source('test.live-call', 'Live call', SYSTEM, 'as-requested'),
  source('test.live-trace', 'Live call trace', SYSTEM, 'never'),
  source('test.compaction-request', 'Compaction', SYSTEM, 'always'),
  source('test.others-changed', 'Others changed', SYSTEM, 'never'),
  source('test.goes-on', 'Work that goes on', SYSTEM, 'always'),
]

const registry = createInputSourceRegistry()
for (const declaration of DOUBLE_SOURCES) registry.register(declaration)

const DERIVED: Readonly<Record<DerivedInputKind, string>> = {
  'background-outcome': 'test.background-outcome',
  'background-stop': 'test.background-stop',
  'live-call': 'test.live-call',
  'live-trace': 'test.live-trace',
  'compaction-request': 'test.compaction-request',
  'others-changed': 'test.others-changed',
  'goes-on': 'test.goes-on',
}
const derived: SessionDerivedInputs = {
  admission(kind) {
    const found = registry.official(inputSourceName(DERIVED[kind]))
    return found.kind === 'absent'
      ? null
      : { declaration: found.declaration, subject: { kind: 'system', component: COMPONENT } }
  },
}

/** The double is the writer of its log: it admits a command's input as a member of the tenant. */
export function admittedGuards(
  command: SessionCommand,
  guards: readonly GuardCommand[],
): readonly GuardCommand[] {
  const subject = { kind: 'member' } as const
  return withIntakeTerms(
    guards,
    prepareIntakeTerms(command, { subject, sources: registry, derived, access: 'allowed' }),
  )
}

export function derivedTerms(): IntakeTerms['derived'] {
  return prepareEntriesTerms(derived)
}

export const logTerms = (observation: Parameters<typeof prepareLogTerms>[0]) =>
  prepareLogTerms(observation, derived)

export function decideCreation(
  command: Extract<SessionCommand, { kind: 'create' }>,
  guards: readonly GuardCommand[],
): Decision {
  return decide(null, command, admittedGuards(command, guards), null, { compaction: null })
}

/** The double reads its own log back: the source each input was admitted by, and whether named sources still reach. */
export function memorySessionReads(held: () => SessionState | null): JournalSessionReads {
  const background = inputSourceName(DERIVED['background-outcome'])
  const live = [inputSourceName(DERIVED['live-call']), inputSourceName(DERIVED['live-trace'])]
  return {
    async provenance(inputs) {
      const state = held()
      const accepted = state === null ? null : pendingAcceptances(state.entries)
      if (state === null || accepted === null)
        return fail(unreadable('the admissions of the log do not read'))
      const admitted = new Map(
        [...accepted].map(([input, { source, said }]) => [
          String(input),
          said === undefined ? { source: source.name } : { source: source.name, said },
        ]),
      )
      return provenanceOf(inputs, admitted, state.snapshot, live, DERIVED['compaction-request'])
    },
    reach: async question => reachOf(held()?.snapshot ?? null, question, { background, live }),
  }
}
