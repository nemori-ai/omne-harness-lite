import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionFailure } from './faces.ts'
import { sessionIntakeLimits, type SessionIntakeLimits } from './intake.ts'
import type { GuardCommand, SessionCommand } from './ports.ts'
import type { RoutedInput } from './values.ts'

/** `<domain>.<name>`. Parsed where a declaration or a request enters; the core never builds one. */
export type InputSourceName = string & { readonly __inputSource: unique symbol }

const NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u

export function parseInputSourceName(text: unknown): InputSourceName | null {
  return typeof text === 'string' && NAME.test(text) ? (text as InputSourceName) : null
}

export function inputSourceName(text: string): InputSourceName {
  const parsed = parseInputSourceName(text)
  if (parsed === null) throw new TypeError(`"${text}" is not an input source name <domain>.<name>`)
  return parsed
}

export type InputSourceDeclaration = Readonly<{
  name: InputSourceName
  label: string
  accepts:
    | Readonly<{ subject: 'member' }>
    | Readonly<{ subject: 'system'; component: string; screened: boolean }>
  wake: 'always' | 'never' | 'as-requested'
  rides?: true
}>

export type IntakeSubject =
  | Readonly<{ kind: 'member'; actor?: string }>
  | Readonly<{ kind: 'system'; component: string }>

export type IntakeAccessVerdict = Readonly<{ access: 'allowed'; subject: IntakeSubject | null }>

/** The values one admission fixes. Computed once, written to the log, never computed again. */
export type AdmittedSource = Readonly<{
  name: InputSourceName
  label: string
  role: 'user' | 'system_reminder'
  wakes: boolean
  entry: 'login' | 'trusted'
  countsTowardCapacity: boolean
  rides?: true
}>

export type SourceRefusal = 'subject-not-accepted' | 'wake-flag-not-allowed'

export type SourceAdmission =
  | Readonly<{ kind: 'admitted'; source: AdmittedSource; parse: boolean; screened: boolean }>
  | Readonly<{ kind: 'refused'; reason: SourceRefusal }>

function subjectAccepted(declaration: InputSourceDeclaration, subject: IntakeSubject): boolean {
  const { accepts } = declaration
  if (accepts.subject === 'member') return subject.kind === 'member'
  return subject.kind === 'system' && subject.component === accepts.component
}

/** The only place an author role is derived: from the subject kind, never from the declaration. */
export function admitSource(
  declaration: InputSourceDeclaration,
  subject: IntakeSubject,
  request: Readonly<{ wake?: boolean }>,
): SourceAdmission {
  if (!subjectAccepted(declaration, subject))
    return { kind: 'refused', reason: 'subject-not-accepted' }
  if (request.wake === true && declaration.wake !== 'as-requested')
    return { kind: 'refused', reason: 'wake-flag-not-allowed' }
  const member = subject.kind === 'member'
  const { name, label, accepts } = declaration
  const wakes =
    declaration.wake === 'as-requested'
      ? request.wake !== false
      : declaration.wake === 'always' && request.wake !== false
  return {
    kind: 'admitted',
    source: {
      name,
      label,
      role: member ? 'user' : 'system_reminder',
      wakes,
      entry: member ? 'login' : 'trusted',
      countsTowardCapacity: member,
      ...(declaration.rides === true && !wakes ? { rides: true } : {}),
    },
    parse: member,
    screened: accepts.subject === 'member' || accepts.screened,
  }
}

export type InputSourceLookup =
  | Readonly<{ kind: 'registered'; declaration: InputSourceDeclaration }>
  | Readonly<{ kind: 'absent' }>

export interface InputSources {
  lookup(name: InputSourceName, tenant: TenantId): InputSourceLookup
  official(name: InputSourceName): InputSourceLookup
}

export type InputSourceRegistry = InputSources &
  Readonly<{
    register(declaration: InputSourceDeclaration): () => void
  }>

function checkedAccepts(
  name: InputSourceName,
  accepts: InputSourceDeclaration['accepts'],
): InputSourceDeclaration['accepts'] {
  if (accepts.subject === 'member') return Object.freeze({ subject: 'member' })
  if (accepts.subject !== 'system' || typeof accepts.component !== 'string' || !accepts.component)
    throw new TypeError(`input source ${name} names no accepted subject`)
  const { component, screened } = accepts
  return Object.freeze({ subject: 'system', component, screened: screened === true })
}

export function checkedDeclaration(declaration: InputSourceDeclaration): InputSourceDeclaration {
  const name = inputSourceName(declaration.name)
  const { label, wake, rides } = declaration
  if (typeof label !== 'string' || label.trim() === '')
    throw new TypeError(`input source ${name} has no label`)
  if (wake !== 'always' && wake !== 'never' && wake !== 'as-requested')
    throw new TypeError(`input source ${name} has no wake rule`)
  if (rides !== undefined && (rides !== true || wake === 'always'))
    throw new TypeError(`input source ${name} always wakes, or says of rides something but true`)
  const accepts = checkedAccepts(name, declaration.accepts)
  return Object.freeze({ name, label, accepts, wake, ...(rides ? { rides } : {}) })
}

export function createInputSourceRegistry(): InputSourceRegistry {
  let held: readonly Readonly<{ declaration: InputSourceDeclaration }>[] = []
  const find = (name: InputSourceName): InputSourceLookup => {
    const named = held.filter(({ declaration }) => declaration.name === name)
    return named.length === 1 ? { kind: 'registered', ...named[0]! } : { kind: 'absent' }
  }
  return Object.freeze({
    register(declaration: InputSourceDeclaration) {
      const mine = { declaration: checkedDeclaration(declaration) }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    lookup: find,
    official: find,
  })
}

export type DerivedInputKind =
  | 'background-outcome'
  | 'background-stop'
  | 'live-call'
  | 'live-trace'
  | 'compaction-request'
  | 'others-changed'
  | 'goes-on'

export type DerivedAdmission = Readonly<{
  declaration: InputSourceDeclaration
  subject: IntakeSubject
}>

export interface SessionDerivedInputs {
  admission(kind: DerivedInputKind): DerivedAdmission | null
}

export type SourceTerms =
  | Readonly<{ kind: 'admitted'; source: AdmittedSource; spoken?: true }>
  | Readonly<{ kind: 'refused'; reason: SourceRefusal }>
  | Readonly<{ kind: 'unavailable'; reason: 'source-absent' | 'subject-absent' }>

export type BudgetTerms =
  | Readonly<{ kind: 'given'; limits: SessionIntakeLimits }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'deferred' }>

export interface SessionIntakeBudget {
  read(tenant: TenantId): Promise<SessionIntakeLimits | null>
}

/** The terms of one commit's intake. The transaction port computes them; `decide` reads them. */
export type IntakeTerms = Readonly<{
  source?: SourceTerms
  budget?: BudgetTerms
  derived?: Readonly<Partial<Record<DerivedInputKind, DerivedAdmission>>>
  verdict?: IntakeAccessVerdict
}>

export const INTAKE_GUARD_OWNER = 'session-intake'
export const INTAKE_BUDGET_REQUIRED = 'the answer depends on the intake budget of the tenant'
const INTAKE_PROTOCOL: GuardCommand['protocol'] = Object.freeze({
  owner: 'session',
  name: 'intake-terms',
  revision: '1',
  digest: 'sha256:session-intake-terms@1',
})

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

export function commandInput(command: SessionCommand): Ordinary | null {
  if (command.kind === 'accept')
    return command.input.value.kind === 'ordinary' ? command.input.value : null
  if (command.kind === 'create') return command.input.creation.initial
  if (command.kind === 'interrupt') return command.input.urgent
  return null
}

function sourceTerms(
  input: Ordinary,
  subject: IntakeSubject | undefined,
  sources: InputSources | null,
  tenant: TenantId,
): SourceTerms {
  if (subject === undefined) return { kind: 'unavailable', reason: 'subject-absent' }
  const name = parseInputSourceName(input.source)
  if (name === null || sources === null) return { kind: 'unavailable', reason: 'source-absent' }
  const found = sources.lookup(name, tenant)
  if (found.kind === 'absent') return { kind: 'unavailable', reason: 'source-absent' }
  const request = input.wake === undefined ? {} : { wake: input.wake }
  const admitted = admitSource(found.declaration, subject, request)
  if (admitted.kind === 'refused') return admitted
  const spoken = subject.kind === 'member' && sources.official(name).kind === 'registered'
  return { kind: 'admitted', source: admitted.source, ...(spoken ? { spoken: true } : {}) }
}

export type IntakeBasis = Readonly<{
  subject: IntakeSubject | undefined
  sources: InputSources | null
  derived: SessionDerivedInputs | null
  budget?: BudgetTerms | undefined
  access?: 'allowed'
}>

export async function budgetTermsOf(
  budget: SessionIntakeBudget | null | undefined,
  command: SessionCommand,
): Promise<BudgetTerms | undefined> {
  if (budget === null || budget === undefined || commandInput(command) === null) return undefined
  try {
    const limits = await budget.read(command.input.tenant)
    return limits === null
      ? { kind: 'unavailable' }
      : { kind: 'given', limits: sessionIntakeLimits(limits) }
  } catch {
    return { kind: 'unavailable' }
  }
}

type Attempt<R> = (budget: BudgetTerms | undefined) => Promise<Outcome<R, SessionFailure>>

export async function commitWithinBudget<R>(
  budget: SessionIntakeBudget | null | undefined,
  command: SessionCommand,
  attempt: Attempt<R>,
): Promise<Outcome<R, SessionFailure>> {
  if (budget === null || budget === undefined || commandInput(command) === null)
    return attempt(undefined)
  const first = await attempt({ kind: 'deferred' })
  if (!('failure' in first)) return first
  const { failure } = first
  const required =
    failure.kind === 'unavailable' &&
    failure.owner === INTAKE_GUARD_OWNER &&
    failure.diagnostic === INTAKE_BUDGET_REQUIRED
  return required ? attempt(await budgetTermsOf(budget, command)) : first
}

const DERIVED_BY_COMMAND: Readonly<Partial<Record<SessionCommand['kind'], DerivedInputKind>>> = {
  stopCall: 'background-stop',
  startCompaction: 'compaction-request',
  finishRun: 'goes-on',
}

const VERDICT_COMMANDS: ReadonlySet<SessionCommand['kind']> = new Set([
  'accept',
  'create',
  'interrupt',
])

function verdictTerms(command: SessionCommand, basis: IntakeBasis): Pick<IntakeTerms, 'verdict'> {
  if (basis.access !== 'allowed' || !VERDICT_COMMANDS.has(command.kind)) return {}
  return { verdict: { access: 'allowed', subject: basis.subject ?? null } }
}

/** Computes the terms of a command where it is committed. It never fails: `decide` answers. */
export function prepareIntakeTerms(
  command: SessionCommand,
  basis: IntakeBasis,
): IntakeTerms | null {
  const verdict = verdictTerms(command, basis)
  const input = commandInput(command)
  if (input !== null) {
    const source = sourceTerms(input, basis.subject, basis.sources, command.input.tenant)
    return basis.budget === undefined
      ? { source, ...verdict }
      : { source, budget: basis.budget, ...verdict }
  }
  if (verdict.verdict !== undefined) return verdict
  const kind =
    command.kind === 'receive' && command.input.fact.kind === 'others-changed'
      ? command.input.fact.kind
      : DERIVED_BY_COMMAND[command.kind]
  const derived = kind === undefined ? null : (basis.derived?.admission(kind) ?? null)
  return derived === null || kind === undefined ? null : { derived: { [kind]: derived } }
}

export function prepareLogTerms(
  {
    consequences,
  }: Readonly<{
    consequences: readonly Readonly<{ kind: string; outcome?: string }>[]
  }>,
  derived: SessionDerivedInputs | null,
): IntakeTerms['derived'] {
  const ends = consequences.some(item => item.kind === 'ended' && item.outcome !== 'cancelled')
  const goesOn = ends ? (derived?.admission('goes-on') ?? null) : null
  return goesOn === null ? {} : { 'goes-on': goesOn }
}

export function prepareEntriesTerms(derived: SessionDerivedInputs | null): IntakeTerms['derived'] {
  const outcome = derived?.admission('background-outcome') ?? null
  const live = derived?.admission('live-call') ?? null
  const trace = derived?.admission('live-trace') ?? null
  return {
    ...(outcome === null ? {} : { 'background-outcome': outcome }),
    ...(live === null ? {} : { 'live-call': live }),
    ...(trace === null ? {} : { 'live-trace': trace }),
  }
}

/** The guards of a commit with the writer's own terms; terms a caller brought are dropped. */
export function withIntakeTerms(
  guards: readonly GuardCommand[],
  terms: IntakeTerms | null,
): readonly GuardCommand[] {
  const own = guards.filter(guard => guard.owner !== INTAKE_GUARD_OWNER)
  if (terms === null) return own
  return [
    ...own,
    {
      owner: INTAKE_GUARD_OWNER,
      participant: 'session',
      protocol: INTAKE_PROTOCOL,
      facts: terms as unknown as JsonValue,
    },
  ]
}

const ADMITTED_SHAPE: Readonly<Record<keyof AdmittedSource, (value: unknown) => boolean>> = {
  rides: value => value === undefined || value === true,
  name: value => parseInputSourceName(value) !== null,
  label: value => typeof value === 'string',
  role: value => value === 'user' || value === 'system_reminder',
  wakes: value => typeof value === 'boolean',
  entry: value => value === 'login' || value === 'trusted',
  countsTowardCapacity: value => typeof value === 'boolean',
}

function isAdmittedSource(value: unknown): value is AdmittedSource {
  if (typeof value !== 'object' || value === null) return false
  const given = value as Readonly<Record<string, unknown>>
  return Object.entries(ADMITTED_SHAPE).every(([member, fits]) => fits(given[member]))
}

function isBudgetTerms(value: unknown): boolean {
  if (value === undefined) return true
  const budget = value as BudgetTerms
  if (budget?.kind === 'unavailable' || budget?.kind === 'deferred') return true
  if (budget?.kind !== 'given') return false
  try {
    sessionIntakeLimits(budget.limits)
    return true
  } catch {
    return false
  }
}

const filled = (value: unknown): boolean => typeof value === 'string' && value.length > 0

function isIntakeSubject(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const subject = value as Readonly<Record<string, unknown>>
  if (subject['kind'] === 'member')
    return subject['actor'] === undefined || filled(subject['actor'])
  return subject['kind'] === 'system' && filled(subject['component'])
}

function isVerdict(value: unknown): boolean {
  if (value === undefined) return true
  const verdict = value as IntakeAccessVerdict | null
  return (
    verdict?.access === 'allowed' && (verdict.subject === null || isIntakeSubject(verdict.subject))
  )
}

export function intakeTermsOf(guards: readonly GuardCommand[]): IntakeTerms | null {
  const guard = guards.find(item => item.owner === INTAKE_GUARD_OWNER)
  if (guard === undefined || typeof guard.facts !== 'object' || guard.facts === null) return null
  const terms = guard.facts as unknown as IntakeTerms
  const admitted = terms.source?.kind === 'admitted' ? terms.source.source : undefined
  if (admitted !== undefined && !isAdmittedSource(admitted)) return null
  return isBudgetTerms(terms.budget) && isVerdict(terms.verdict) ? terms : null
}

export function admitDerivedOf(
  derived: IntakeTerms['derived'],
  kind: DerivedInputKind,
  request: Readonly<{ wake?: boolean }>,
): AdmittedSource | null {
  return admitDerived(derived?.[kind], request)
}

export function admitDerived(
  admission: DerivedAdmission | undefined,
  request: Readonly<{ wake?: boolean }>,
): AdmittedSource | null {
  if (admission === undefined) return null
  const admitted = admitSource(admission.declaration, admission.subject, request)
  return admitted.kind === 'admitted' ? admitted.source : null
}

export const noTerms = (what: string): Extract<SessionFailure, { kind: 'unavailable' }> => ({
  kind: 'unavailable',
  owner: INTAKE_GUARD_OWNER,
  diagnostic: `the source of ${what} is not registered, or refuses Session`,
})
