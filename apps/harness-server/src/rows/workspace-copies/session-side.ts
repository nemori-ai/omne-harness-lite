import { createHash } from 'node:crypto'
import type {
  EnabledExtension,
  ExtensionInput,
  ExtensionInvocationResult,
  ExtensionPosition,
} from '@omne-harness/agent-contract'
import { access, type TenantId } from '@omne-harness/legal-identity'
import {
  inputSourceName,
  type HeardChange,
  type InputSourceDeclaration,
  type SessionId,
  type WorkPort,
} from '@omne-harness/session-contract'
import {
  lineOfWork,
  operationId,
  type CopyFinished,
  type LineFinished,
  type LineOfWork,
  type OperationId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import type { SystemExtensionProvider } from '../system-extensions/index.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { goOnWithCheck } from './checks.ts'
import type { RoundEnd } from './happened.ts'
import { createStepSide, type BeforeStep, type StepSidePorts } from './step-side.ts'
import { notLandedText, sentBackText } from './words.ts'

export const LANDING_EXTENSION = 'workspace-landing'
export const LANDING_SOURCE = inputSourceName('workspace.landing')
const OWNER = 'harness-server/workspace-copies'
const SESSIONS_REMEMBERED = 5_000

export const landingInputSource = (component: string): InputSourceDeclaration => ({
  name: LANDING_SOURCE,
  label: 'Landing',
  accepts: { subject: 'system', component, screened: false },
  wake: 'always',
})

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const MEMBER: EnabledExtension<ExtensionPosition> = Object.freeze({
  declaration: Object.freeze({
    name: 'workspace_landing',
    position: 'before_terminal',
    power: 'veto',
    implementation: Object.freeze({ kind: 'builtin', builtinName: 'workspace_landing' }),
    onError: 'treat_as_veto',
    unavailability: 'veto',
  }),
  implementation: Object.freeze({
    owner: OWNER,
    name: 'workspace_landing',
    revision: '1',
    digest: sha256(`${OWNER}:workspace_landing/1`),
  }),
})

const OBSERVED: ExtensionInvocationResult = { kind: 'output', value: { kind: 'observed' } }
const VETO: ExtensionInvocationResult = {
  kind: 'output',
  value: {
    kind: 'veto',
    reason: 'what the agent changed is not in the source yet, and it was told what is left to do',
  },
}

type Passed = Pick<ExtensionInput, 'execution' | 'passage' | 'acted'>
const passOf = ({ execution, passage }: Passed) => `${execution}/${passage}`

/** No answer yet: the Agent waits, and asks the same again. */
const unresolved = (input: Passed): ExtensionInvocationResult => ({
  kind: 'invocationUnresolved',
  start: { kind: 'unknown' },
  recovery: { owner: OWNER, record: input.passage, revision: '1', digest: sha256(passOf(input)) },
})

function reminder(id: string, text: string) {
  const digest = sha256(id)
  return {
    id: `msg_${digest.slice(0, 40)}`,
    role: 'system_reminder' as const,
    blocks: [
      {
        kind: 'text' as const,
        id: `blk_${digest.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text,
      },
    ],
  }
}

export type SessionSidePorts = Readonly<{
  copies(): WorkspaceCopies<unknown> | undefined
  lines: Pick<WorkPort, 'send'>
  replyOf(at: Readonly<{ tenant: TenantId; session: SessionId }>): Promise<string>
  /** Whether the running round has the input now, and takes it with its next step. */
  handedIn(
    at: Readonly<{ tenant: TenantId; session: SessionId }>,
    input: string,
    signal: AbortSignal,
  ): Promise<boolean>
  attached: StepSidePorts['attached']
  now(): number
  warn(line: string): void
}>

type At = Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>

export type SessionSide = Readonly<{
  say(
    at: Readonly<{ tenant: TenantId; session: SessionId }>,
    request: string,
    text: string,
    othersChanged?: readonly HeardChange[],
  ): Promise<string | null>
  extension: SystemExtensionProvider
  /** Known here alone: after a restart nothing is told of a round that ended before it. */
  endOf(session: string): RoundEnd | null
  /** Whoever goes on working waits for no landing any more. `within` ends with the time a step waits. */
  beforeStep(
    at: Readonly<{
      principal: unknown
      tenant: TenantId
      execution: string
      within: AbortSignal
    }>,
  ): Promise<BeforeStep>
}>

const isAllIn = (finished: CopyFinished): boolean =>
  finished.kind === 'nothing-to-land' ||
  (finished.kind === 'ended' && finished.end.kind === 'landed')

const isComplete = (subject: object): boolean => {
  const { proposed } = subject as Readonly<{ proposed?: Readonly<{ kind?: unknown }> }>
  return proposed?.kind === 'complete'
}

const lineNamed = (session: SessionId): LineOfWork => {
  const named = lineOfWork(session)
  if (named === null) throw new TypeError('a line of work has a name that is none')
  return named
}

function createEnds(now: () => number) {
  const ends = new Map<string, RoundEnd>()
  return {
    of: (session: string): RoundEnd | null => ends.get(session) ?? null,
    forget: (session: string) => void ends.delete(session),
    noted(session: string, landed: RoundEnd['landed'] | null): void {
      const known = ends.get(session) ?? { sinceMs: now(), landed: [] }
      ends.set(session, { ...known, ...(landed !== null && { landed }) })
      const [oldest] = ends.keys()
      if (ends.size > SESSIONS_REMEMBERED && oldest !== undefined) ends.delete(oldest)
    },
  }
}

async function sorted(
  ports: SessionSidePorts,
  at: At,
  { copies }: LineFinished,
  said: string,
): Promise<void> {
  const landed = copies.flatMap(({ finished }) =>
    finished.kind === 'ended' && finished.end.kind === 'landed' ? [finished.end.landing] : [],
  )
  const of = { landed: landed.at(-1) ?? null, said }
  const noted = await ports
    .copies()
    ?.landed.sorted(access(at.principal, at.tenant), lineNamed(at.session), of)
  if (noted === 'unavailable') ports.warn(`what ${at.session} took out by hand is not noted`)
}

export function createSessionSide(ports: SessionSidePorts): SessionSide {
  /** By session, the round of which it is known here that its copies are open and wait for nothing. Between two rounds a copy may close by itself, so the next one asks anew. */
  const quiet = new Map<SessionId, string>()
  const remember = (session: SessionId, execution: string): void => {
    quiet.delete(session)
    quiet.set(session, execution)
    const [oldest] = quiet.keys()
    if (quiet.size > SESSIONS_REMEMBERED && oldest !== undefined) quiet.delete(oldest)
  }

  const ends = createEnds(ports.now)
  const step = createStepSide({
    copies: ports.copies,
    attached: ports.attached,
    async tell(at, request, text, signal) {
      const arrived = await say(at, request, text)
      return arrived !== null && (await ports.handedIn(at, arrived, signal))
    },
    warn: ports.warn,
  })

  async function say(
    { tenant, session }: Pick<At, 'tenant' | 'session'>,
    request: string,
    text: string,
    othersChanged: readonly HeardChange[] = [],
  ): Promise<string | null> {
    const sent = await ports.lines.send({
      tenant,
      session,
      source: LANDING_SOURCE,
      request,
      input: id => ({
        kind: 'ordinary',
        input: id,
        message: reminder(id, text) as never,
        origin: { owner: OWNER, record: id, revision: '1', digest: `sha256:${sha256(id)}` },
        source: LANDING_SOURCE,
        ...(othersChanged.length > 0 && { othersChanged }),
      }),
    })
    return sent.kind === 'arrived' ? sent.input : null
  }

  async function finish(at: At, input: Passed, about: string) {
    const copies = ports.copies()
    if (copies === undefined) return null
    const { principal, tenant, session } = at
    const ask = async (pass: string) =>
      copies.finish(access(principal, tenant), lineNamed(session), {
        pass: operationId(`end-${sha256(pass)}`) as OperationId,
        about,
        run: input.execution,
      })
    const answer = await ask(passOf(input))
    // It was taken for over, and it is not: the same round says it again.
    const isLeft =
      answer.kind === 'asked' &&
      answer.copies.some(
        ({ finished }) => finished.kind === 'ended' && finished.end.kind === 'called-away',
      )
    return isLeft ? ask(`${passOf(input)}/again`) : answer
  }

  async function sentBack(at: At, { copies }: LineFinished, input: Passed, signal: AbortSignal) {
    const reworks = copies.flatMap(({ finished }) =>
      finished.kind === 'ended' && finished.end.kind === 'sent-back' ? [finished.end.rework] : [],
    )
    if (reworks.length === 0) return null
    const text = reworks.map(sentBackText).join('\n\n')
    const arrived = await say(at, passOf(input), text)
    if (arrived === null) return unresolved(input)
    return (await ports.handedIn(at, arrived, signal)) ? VETO : unresolved(input)
  }

  async function check(at: At, { copies }: LineFinished, { acted = [] }: Passed) {
    for (const { copy, finished } of copies) {
      if (finished.kind !== 'waiting' || finished.check === null) continue
      const goesOn = goOnWithCheck(finished.check, acted)
      if (goesOn.kind === 'act') return goesOn
      const { end, isPrepared } = goesOn
      const of = { copy, id: finished.check.id, isPrepared, end }
      await ports.copies()?.checked(access(at.principal, at.tenant), lineNamed(at.session), of)
    }
    return null
  }

  async function before(
    at: At,
    input: Passed,
    signal: AbortSignal,
  ): Promise<ExtensionInvocationResult> {
    quiet.delete(at.session)
    ends.noted(at.session, null)
    await step.settled(at.session, signal)
    const reply = await ports.replyOf(at)
    const answer = await finish(at, input, reply)
    if (answer === null || answer.kind === 'unavailable') return unresolved(input)
    if (answer.kind === 'not-permitted') return OBSERVED
    if (!answer.isOver) return (await check(at, answer, input)) ?? unresolved(input)
    remember(at.session, input.execution)
    const sentOn = await sentBack(at, answer, input, signal)
    if (sentOn !== null) return sentOn
    const landed = answer.copies.flatMap(({ copy, finished }) => (isAllIn(finished) ? [copy] : []))
    ends.noted(at.session, landed)
    await sorted(ports, at, answer, reply)
    const text = notLandedText(answer)
    if (text === null) return OBSERVED
    return { kind: 'output', value: { kind: 'inject', message: reminder(passOf(input), text) } }
  }

  return {
    say,
    endOf: ends.of,
    extension: {
      name: LANDING_EXTENSION,
      members: [MEMBER],
      async invoke({ principal, tenant }, _member, input, signal) {
        const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
        if (session === undefined || !isComplete(input.subject)) return OBSERVED
        const { execution, passage, acted } = input as Passed
        const passed = { execution, passage, ...(acted !== undefined && { acted }) }
        try {
          return await before({ principal, tenant, session }, passed, signal)
        } catch (error) {
          ports.warn(`the end of a round in ${session} waits: ${String(error)}`)
          return unresolved(passed)
        }
      },
    },

    async beforeStep({ principal, tenant, execution, within }) {
      const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
      const copies = ports.copies()
      if (session === undefined || copies === undefined) return { isMore: false }
      const line = lineNamed(session)
      ends.forget(session)
      if (quiet.get(session) !== execution) {
        await copies.beginRound(access(principal, tenant), line, execution)
        await copies.callAway(access(principal, tenant), line, null)
        remember(session, execution)
      }
      return step.before({ principal, tenant, session, line }, within)
    },
  }
}
