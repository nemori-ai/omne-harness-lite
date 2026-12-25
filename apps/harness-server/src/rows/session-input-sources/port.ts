import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { judgeMessage } from '@omne-harness/message'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortFactory } from '@omne-harness/plugin-protocol'
import {
  parseInputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceName,
  type RoutedInput,
  type SessionId,
  type WorkLines,
  type WorkSent,
} from '@omne-harness/session-contract'
import {
  sessionKey,
  workLinesKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import {
  createSessionCalls,
  localityKey,
  type Asked,
  type Locality,
  type SessionCalls,
  type SlotAccess,
} from '../../locality/index.ts'

export const SESSIONS_PORT = 'sessions'

export type SessionsPortDeps = Readonly<{
  /** Session's own intake of now, as the intake caller class; undefined while Session is not there. */
  accept(): Accept | undefined
}>

type Accept = SessionService['work']['accept']

export type Send = Readonly<{
  source: InputSourceName
  session: SessionId
  text: string
  request: string
  wake?: boolean
}>

const SHAPE = 'the input is { source, session, text, request, wake? }'
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** What a call asks, or why it is no send: every field is checked before Session is asked. */
function sendOf(input: unknown, plugin: string): Send | Readonly<{ refused: string }> {
  if (typeof input !== 'object' || input === null) return { refused: `invalid: ${SHAPE}` }
  const { source, session, text: words, request, wake } = input as Record<string, unknown>
  const name = parseInputSourceName(source)
  if (name === null) return { refused: 'invalid: source is <plugin>.<name>' }
  if (!name.startsWith(`${plugin}.`))
    return { refused: `not-its-source: ${name} is not a source of ${plugin}` }
  if (!text(session)) return { refused: 'invalid: session is the id of a session' }
  if (!text(words)) return { refused: 'invalid: text is a text that is not empty' }
  if (!text(request)) return { refused: 'invalid: request is a text that is not empty' }
  if (wake !== undefined && typeof wake !== 'boolean')
    return { refused: 'invalid: wake is true or false' }
  const sent = { source: name, session: session as SessionId, text: words, request }
  return wake === undefined ? sent : { ...sent, wake }
}

/** The one input a request is: its ids and words come from the request alone, so sending it again is the same input. */
export function sourceInputOf(
  owner: string,
  send: Send,
  input: InputId,
): Extract<RoutedInput, { kind: 'ordinary' }> | Readonly<{ refused: string }> {
  const id = createHash('sha256').update(`plugin-sessions/1:message/${input}`).digest('hex')
  const message = judgeMessage({
    id: `msg_${id.slice(0, 40)}`,
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: send.text,
      },
    ],
  })
  if (!('ok' in message)) return { refused: `invalid: text makes no message: ${message.rejected}` }
  const origin = { owner, record: send.request, revision: '1' }
  return {
    kind: 'ordinary',
    input,
    message: message.ok,
    origin: { ...origin, digest: `sha256:${id}` },
    source: send.source,
    ...(send.wake === undefined ? {} : { wake: send.wake }),
  }
}

function told(sent: WorkSent): PortAnswer {
  switch (sent.kind) {
    case 'arrived':
      return { outcome: 'done', value: { session: sent.session, input: sent.input } }
    case 'unknown':
      return { outcome: 'unknown' }
    case 'later':
      return { outcome: 'unavailable', reason: sent.diagnostic }
    case 'refused': {
      const { reason, detail } = sent
      return { outcome: 'refused', reason: detail === reason ? reason : `${reason}: ${detail}` }
    }
  }
}

/** The intake lent to plugins: one input to the work of a session of the tenant, as the caller, under a source of this plugin. */
export function sessionsPort(
  lines: () => Pick<WorkLines<unknown>, 'send'> | undefined,
): PortFactory<PortCaller> {
  return ({ principal, tenant, plugin }) => ({
    async send(input: unknown) {
      const asked = sendOf(input, plugin)
      if ('refused' in asked) return { outcome: 'refused', reason: asked.refused }
      const legal = tenantCodec.parse(tenant)
      const work = lines()
      if (!legal.ok || work === undefined)
        return { outcome: 'unavailable', reason: 'Session is not there now' }
      const valueIn = (id: InputId) => sourceInputOf(`plugin:${plugin}`, asked, id)
      const { session: address, source, request } = asked
      const at = { tenant: legal.value, source, request, session: address }
      const first = valueIn(sourceRequestIdentities(at).input)
      if ('refused' in first) return { outcome: 'refused', reason: first.refused }
      return told(
        await work.send({
          principal,
          tenant: legal.value,
          address,
          source,
          request,
          input: id => ({ ...first, input: id }),
        }),
      )
    },
  })
}

type Work = SessionService['work']
type Management = SessionService['management']
type IntakeOp = 'accept' | 'readInputFate' | 'interrupt' | 'stopCall' | 'cancelRun'

export const SESSION_INTAKE_TOPIC = 'session.intake'

const held = new WeakMap<Context, { calls: SessionCalls<IntakeOp> | undefined }>()

function heldOf(ctx: Context): { calls: SessionCalls<IntakeOp> | undefined } {
  const known = held.get(ctx.root)
  if (known !== undefined) return known
  const made = { calls: undefined }
  held.set(ctx.root, made)
  return made
}

const workOf = (ctx: Context): (() => Work | undefined) => {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  return () => (intake.get(sessionKey, false) as SessionService | undefined)?.work
}

const managementOf = (ctx: Context): (() => Management | undefined) => {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  return () => (intake.get(sessionKey, false) as SessionService | undefined)?.management
}

const coordinatorOf = (ctx: Context): (() => Work | undefined) => {
  const coordinator = ctx.intercept(sessionKey, { caller: 'coordinator' })
  return () => (coordinator.get(sessionKey, false) as SessionService | undefined)?.work
}

const maintainerOf = (ctx: Context): (() => Work | undefined) => {
  const maintainer = ctx.intercept(sessionKey, { caller: 'maintainer' })
  return () => (maintainer.get(sessionKey, false) as SessionService | undefined)?.work
}

const isOutcome = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && ('ok' in value || 'failure' in value)

export function viaHolder<R>(
  calls: SessionCalls<IntakeOp>,
  op: IntakeOp,
  request: Readonly<{ session: string }>,
  lost: (said: Exclude<Asked<unknown>, { kind: 'answered' | 'absent' }>) => R,
): Promise<R> {
  return calls.call(op, request as SlotAccess & typeof request).then(asked => {
    if (asked.kind === 'answered' && isOutcome(asked.answer)) return asked.answer as R
    if (asked.kind === 'unavailable' || asked.kind === 'unknown') return lost(asked)
    return lost({ kind: 'unknown', diagnostic: 'the holder gave no outcome' })
  })
}

const OWNER = '@omne-harness/session-input-sources'

export function answerSessionIntake(ctx: Context): void {
  const slot = heldOf(ctx)
  const work = workOf(ctx)
  const management = managementOf(ctx)
  const coordinator = coordinatorOf(ctx)
  const maintainer = maintainerOf(ctx)
  const away = {
    failure: { kind: 'unavailable', owner: OWNER, diagnostic: 'Session is not here now' },
  }
  ctx.inject([localityKey], function sessionIntakeCalls(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(() => {
      const calls = createSessionCalls<IntakeOp>({
        locality,
        topic: SESSION_INTAKE_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: {
          accept: async input => work()?.accept(input as never) ?? away,
          readInputFate: async input => work()?.readInputFate(input as never) ?? away,
          interrupt: async input => management()?.interrupt(input as never) ?? away,
          stopCall: async input => coordinator()?.stopCall(input as never) ?? away,
          cancelRun: async input => maintainer()?.cancelRun(input as never) ?? away,
        },
      })
      slot.calls = calls
      return () => {
        if (slot.calls === calls) slot.calls = undefined
        calls.withdraw()
      }
    }, 'session-input-sources.intake-calls')
  })
}

/** The intake as this release has it: Session's face for the intake caller class, read at each call, made where the session is held. */
export function sessionsPortDeps(ctx: Context): SessionsPortDeps {
  const work = workOf(ctx)
  return {
    accept() {
      const here = work()
      if (here === undefined) return undefined
      const calls = heldOf(ctx).calls
      if (calls === undefined) return request => here.accept(request)
      return request =>
        viaHolder(calls, 'accept', request, said =>
          said.kind === 'unknown'
            ? { failure: { kind: 'commit-unknown', operation: request.operation } }
            : { failure: { kind: 'unavailable', owner: OWNER, diagnostic: said.diagnostic } },
        )
    },
  }
}

type Committing<I, R> = (input: I) => R
type Interrupt = Committing<
  Parameters<Management['interrupt']>[0],
  ReturnType<Management['interrupt']>
>
type StopCall = Committing<Parameters<Work['stopCall']>[0], ReturnType<Work['stopCall']>>
type CancelRun = Committing<Parameters<Work['cancelRun']>[0], ReturnType<Work['cancelRun']>>

function heldCommit<I extends Readonly<{ session: string; operation: string }>, R>(
  ctx: Context,
  op: IntakeOp,
  here: () => Committing<I, Promise<R>> | undefined,
): Committing<I, Promise<R>> | undefined {
  const face = here()
  if (face === undefined) return undefined
  const calls = heldOf(ctx).calls
  if (calls === undefined) return face
  return request =>
    viaHolder(calls, op, request, said => {
      const { diagnostic = 'unknown' } = said
      const failure =
        said.kind === 'unknown'
          ? { kind: 'commit-unknown', operation: request.operation }
          : { kind: 'unavailable', owner: OWNER, diagnostic }
      return { failure } as R
    })
}

export function interruptOf(ctx: Context): () => Interrupt | undefined {
  const management = managementOf(ctx)
  return () =>
    heldCommit(ctx, 'interrupt', () => {
      const face = management()
      return face === undefined ? undefined : input => face.interrupt(input)
    })
}

export function stopCallOf(ctx: Context): () => StopCall | undefined {
  const coordinator = coordinatorOf(ctx)
  return () =>
    heldCommit(ctx, 'stopCall', () => {
      const work = coordinator()
      return work === undefined ? undefined : input => work.stopCall(input)
    })
}

export function cancelRunOf(ctx: Context): () => CancelRun | undefined {
  const maintainer = maintainerOf(ctx)
  return () =>
    heldCommit(ctx, 'cancelRun', () => {
      const work = maintainer()
      return work === undefined ? undefined : input => work.cancelRun(input)
    })
}

/** Where an input is now, as the intake caller class reads it where the session is held; undefined while Session is not there. It is not lent to plugins. */
export function inputFateRead(ctx: Context): () => Work['readInputFate'] | undefined {
  const work = workOf(ctx)
  return () => {
    const here = work()
    if (here === undefined) return undefined
    const calls = heldOf(ctx).calls
    if (calls === undefined) return request => here.readInputFate(request)
    return request =>
      viaHolder(calls, 'readInputFate', request, said => ({
        failure: { kind: 'unavailable', owner: OWNER, diagnostic: said.diagnostic ?? 'unknown' },
      }))
  }
}

export const sessionsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: SESSIONS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${SESSIONS_PORT}@session-input-sources`,
  item: {
    make: sessionsPort(() => ctx.get(workLinesKey, false) ?? undefined),
    methods: {
      send: {
        takes: {
          kind: 'object',
          fields: {
            source: {
              shape: { kind: 'text' },
              says: '<plugin>.<name>, a source this plugin declares on session.input-sources',
            },
            session: { shape: { kind: 'text' } },
            text: { shape: { kind: 'text' } },
            request: {
              shape: { kind: 'text' },
              says: 'your own id of this send: the same request is the same input',
            },
            wake: {
              shape: { kind: 'boolean' },
              optional: true,
              says: 'only if the source wakes as requested',
            },
          },
        },
        says: 'one input to a session of this tenant, as the person who calls',
        answers:
          'done with { session, input }, the session that took the input and its id there, the same for the same request: another session than the one asked when that one handed its work on; refused with the reason Session gives (denied when the caller is not a person of the tenant, not-its-source, invalid with the field); unavailable; unknown',
      },
    },
    example:
      '{"port": "session-input", "method": "send", "input": {"source": "notes.inbox", "session": "ses_…", "text": "a new mail arrived", "request": "send-1"}}',
  } satisfies PortItem,
})
