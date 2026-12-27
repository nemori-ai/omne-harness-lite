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
  type InputSourceDeclaration,
  type SessionId,
  type WorkPort,
} from '@omne-harness/session-contract'
import {
  lineOfWork,
  operationId,
  type LineFinished,
  type LineOfWork,
  type OperationId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import type { SystemExtensionProvider } from '../system-extensions/index.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { goOnWithCheck } from './checks.ts'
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
  warn(line: string): void
}>

type At = Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>

export type SessionSide = Readonly<{
  extension: SystemExtensionProvider
  /** Whoever goes on working waits for no landing any more. */
  beforeStep(at: Readonly<{ principal: unknown; tenant: TenantId }>): Promise<void>
}>

const isComplete = (subject: object): boolean => {
  const { proposed } = subject as Readonly<{ proposed?: Readonly<{ kind?: unknown }> }>
  return proposed?.kind === 'complete'
}

const lineNamed = (session: SessionId): LineOfWork => {
  const named = lineOfWork(session)
  if (named === null) throw new TypeError('a line of work has a name that is none')
  return named
}

export function createSessionSide(ports: SessionSidePorts): SessionSide {
  /** The sessions of which it is known here that they wait for nothing. One that is forgotten is asked about once more. */
  const quiet = new Set<SessionId>()
  const remember = (session: SessionId): void => {
    quiet.add(session)
    const [oldest] = quiet
    if (quiet.size > SESSIONS_REMEMBERED && oldest !== undefined) quiet.delete(oldest)
  }

  async function finish(at: At, input: Passed) {
    const copies = ports.copies()
    if (copies === undefined) return null
    const { principal, tenant, session } = at
    const ask = async (pass: string) =>
      copies.finish(access(principal, tenant), lineNamed(session), {
        pass: operationId(`end-${sha256(pass)}`) as OperationId,
        about: await ports.replyOf({ tenant, session }),
        uncheckedFor: null,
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

  /** What is left to do is told as an input, so that the same round takes one more step for it. */
  async function sentBack(at: At, { copies }: LineFinished, input: Passed, signal: AbortSignal) {
    const reworks = copies.flatMap(({ finished }) =>
      finished.kind === 'ended' && finished.end.kind === 'sent-back' ? [finished.end.rework] : [],
    )
    if (reworks.length === 0) return null
    const text = reworks.map(sentBackText).join('\n\n')
    const sent = await ports.lines.send({
      tenant: at.tenant,
      session: at.session,
      source: LANDING_SOURCE,
      request: passOf(input),
      input: id => ({
        kind: 'ordinary',
        input: id,
        message: reminder(id, text) as never,
        origin: { owner: OWNER, record: id, revision: '1', digest: `sha256:${sha256(id)}` },
        source: LANDING_SOURCE,
      }),
    })
    if (sent.kind !== 'arrived') return unresolved(input)
    return (await ports.handedIn(at, sent.input, signal)) ? VETO : unresolved(input)
  }

  /** Null: no copy of the line waits for a check. What came of one is told, and the landing goes on by itself. */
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
    const answer = await finish(at, input)
    if (answer === null || answer.kind === 'unavailable') return unresolved(input)
    if (answer.kind === 'not-permitted') return OBSERVED
    if (!answer.isOver) return (await check(at, answer, input)) ?? unresolved(input)
    remember(at.session)
    const sentOn = await sentBack(at, answer, input, signal)
    if (sentOn !== null) return sentOn
    const text = notLandedText(answer)
    if (text === null) return OBSERVED
    return { kind: 'output', value: { kind: 'inject', message: reminder(passOf(input), text) } }
  }

  return {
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

    async beforeStep({ principal, tenant }) {
      const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
      const copies = ports.copies()
      if (session === undefined || copies === undefined || quiet.has(session)) return
      await copies.callAway(access(principal, tenant), lineNamed(session), null)
      remember(session)
    },
  }
}
