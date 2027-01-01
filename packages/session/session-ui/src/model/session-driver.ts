import { committedMessages, isUnsent } from './session-sends.ts'
import type { CreateChoice, CreatePlace, MadeAnswer } from './session-start.ts'
import type { Together } from './attached-here.ts'
import type { KeptItem } from './place-memory.ts'
import { listedFiles, type ListedFiles } from './file-preview.ts'
import type { SenderSeen } from './composer-assistant.ts'
import type { Outbox, UnderWay } from './draft-desk.ts'
import type { SentMention } from './looking-at.ts'
import type { Plain } from './plain.ts'
import { saidAgain } from './said-again.ts'
import type { MentionQuery } from './mention-list.ts'
import { mentionsIn, type Words as Written } from './words.ts'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  userMessageId,
  userMessage,
  type UserAttachment,
  type ObserveSessionFrame,
  type SessionProtocol,
} from '@omne-harness/session-protocol'
import {
  INITIAL_WORKSPACE,
  stepWorkspace,
  type Workspace,
  type WorkspaceEffect,
  type WorkspaceEvent,
} from './workspace.ts'
import type { FateAnswer } from './reply.ts'
import { BUSY, GONE, NO_WORDS, sayFate, type Said, type SayAnswer, type SayTarget } from './say.ts'
import {
  sayBlocked,
  type Open,
  type PendingInput,
  type State,
  type SayTo,
  type SendHow,
  type Urgency,
  type Words,
} from './session-machine.ts'
import { readTowardAsOnePage, type Toward } from './older-pages.ts'

export type SessionDriverDeps = Readonly<{
  client: ClientOf<SessionProtocol>
  tenant: TenantId
  newId?: () => string
  newPlace?: () => CreatePlace
  together?: (createCallId: string, items: readonly KeptItem[]) => Promise<Together>
  /** Told once a session was made without some it was to start with. */
  leftOut?: (session: string, place: CreatePlace) => void
  created?: (session: string) => void
  schedule?: (run: () => void, delayMs: number) => () => void
  outbox?: Outbox
}>

export type Outgoing = Readonly<{
  words: Written
  attachments?: readonly UserAttachment[]
  mentions?: readonly SentMention[]
  seen?: SenderSeen
  how?: SendHow
}>

type NotLeft = Readonly<{ outcome: 'unavailable' }>
type LocateQuery = Parameters<ClientOf<SessionProtocol>['locate-mention']>[0]
type AnswerOf<K extends 'search-mentions' | 'locate-mention'> =
  | Awaited<ReturnType<ClientOf<SessionProtocol>[K]>>
  | NotLeft
export type MentionsAnswer = AnswerOf<'search-mentions'>
export type LocatedAnswer = AnswerOf<'locate-mention'>

type NewSession = Omit<CreateChoice, keyof CreatePlace> &
  Readonly<{ place?: CreatePlace | null; first?: Words | null }>

const HISTORY_PAGE_BYTES = '65536'
export const BACK_SETTLE_MS = 250
/** A Run that begins is told of in a few changes some tens of milliseconds apart: one read takes them together. */
export const GATHER_MS = 60

type ListNews = 'list-back' | 'list-changed'

// The client throws only before anything is sent, so such a call provably did not leave: local unavailable.
export function notSent<T>(
  call: () => Promise<T>,
): Promise<T | { readonly outcome: 'unavailable' }> {
  return Promise.resolve()
    .then(call)
    .catch(() => ({ outcome: 'unavailable' as const }))
}

type Peer = Pick<Required<SessionDriverDeps>, 'client' | 'tenant' | 'together' | 'outbox'>

type CallEffect = Exclude<
  WorkspaceEffect,
  { kind: 'observe' | 'stop-observing' | 'reconnect-later' }
>

type Calls = {
  readonly [K in CallEffect['kind']]: (
    effect: Extract<CallEffect, { kind: K }>,
    peer: Peer,
  ) => Promise<WorkspaceEvent>
}

function historyBody(
  tenant: TenantId,
  session: string,
  request: Extract<CallEffect, { kind: 'read-history' }>['request'],
) {
  return request.cursor === null
    ? {
        tenant,
        session,
        cursor: null,
        direction: 'backward' as const,
        pageBytes: HISTORY_PAGE_BYTES,
      }
    : { tenant, session, cursor: request.cursor }
}

const PART_BYTES = '1048576'

type HistoryAnswer = Awaited<ReturnType<ClientOf<SessionProtocol>['read-history']>>

async function entryPayload(
  { client, tenant }: Peer,
  session: string,
  entryId: string,
  bytes: number,
): Promise<JsonValue | null> {
  let text = ''
  let offset: number | null = 0
  while (offset !== null) {
    const part = await client['read-history-entry']({
      tenant,
      session,
      entryId,
      offset,
      partBytes: PART_BYTES,
    })
    if (part.outcome !== 'succeeded') return null
    text += part.body.text
    offset = part.body.next
  }
  const read = readJsonText(text, {
    maxBytes: bytes,
    maxDepth: 64,
    maxItems: 100_000,
    maxMembers: 100_000,
    maxStringLength: bytes,
    maxNumberLength: 100,
  })
  return read.kind === 'ok' ? read.value : null
}

async function readHistory(
  peer: Peer,
  session: string,
  request: Extract<CallEffect, { kind: 'read-history' }>['request'],
): Promise<HistoryAnswer> {
  const answer = await peer.client['read-history'](historyBody(peer.tenant, session, request))
  if (answer.outcome !== 'succeeded') return answer
  if (answer.body.entries.every(entry => entry.withheld === undefined)) return answer
  const entries = []
  for (const { withheld, ...entry } of answer.body.entries) {
    const payload =
      withheld === undefined
        ? entry.payload
        : await entryPayload(peer, session, entry.entryId, withheld.bytes)
    if (payload === null) return { outcome: 'basis-unavailable' }
    entries.push({ ...entry, payload })
  }
  return { ...answer, body: { ...answer.body, entries } }
}

function snapshotParts(): (frame: ObserveSessionFrame) => ObserveSessionFrame | null {
  let text = ''
  return frame => {
    if (frame.kind !== 'snapshot' || frame.part === undefined) {
      text = ''
      return frame
    }
    text += frame.part.text
    if (!frame.part.last) return null
    const read = readJsonText(text, {
      maxBytes: text.length * 3,
      maxDepth: 64,
      maxItems: 100_000,
      maxMembers: 100_000,
      maxStringLength: text.length,
      maxNumberLength: 100,
    })
    text = ''
    const { part: _part, ...whole } = frame
    return read.kind === 'ok' ? { ...whole, value: read.value } : whole
  }
}

async function made(
  {
    createCallId,
    definition,
    model,
    resource,
    places,
  }: Extract<CallEffect, { kind: 'create-session' }>,
  { client, together }: Peer,
): Promise<MadeAnswer> {
  const kept = places === undefined ? null : await together(createCallId, places)
  if (kept?.kind === 'refused')
    return { outcome: 'not-together', places: kept.places, text: kept.text }
  if (kept?.kind === 'unknown') return { outcome: 'together-unknown' }
  const start = kept === null ? resource : ({ kind: 'drb', drb: kept.drb } as const)
  return notSent(() =>
    client['create-session']({
      createCallId,
      purpose: '',
      ...(definition === undefined ? {} : { definition }),
      ...(model === undefined ? {} : { model }),
      ...(start === undefined ? {} : { resource: start }),
    }),
  )
}

const CALLS: Calls = {
  'list-sessions': ({ token, cursor, within }, { client, tenant }) => {
    const only =
      within === undefined
        ? cursor === null
          ? { withWorkspaces: true }
          : {}
        : { workspace: within }
    return notSent(() =>
      client['list-sessions']({ tenant, cursor, conversations: true, pinnedFirst: true, ...only }),
    ).then(answer => ({ kind: 'list-read', token, answer, within }))
  },
  'create-session': (effect, peer) =>
    made(effect, peer).then(answer => ({
      kind: 'create-answered',
      createCallId: effect.createCallId,
      answer,
    })),
  'query-create-session': ({ createCallId }, { client, tenant }) =>
    notSent(() => client['query-create-session']({ tenant, createCallId })).then(answer => ({
      kind: 'create-confirmed',
      createCallId,
      answer,
    })),
  'send-input': (
    { session, acceptId, inputId, text, attachments, mentions, seen, how },
    { client, tenant, outbox },
  ) =>
    notSent(async () => {
      await outbox.leaving(session, {
        acceptId,
        inputId,
        words: saidAgain(text, mentions as unknown as Plain, []),
        attachments,
        ...(mentions === undefined ? {} : { mentions }),
        ...(seen === undefined ? {} : { seen }),
        ...(how === undefined ? {} : { how }),
      })
      const body = {
        tenant,
        session,
        acceptId,
        inputId,
        message: await userMessage({ inputId, text, attachments }),
        ...(seen === undefined ? {} : { seen }),
      }
      const send = (whole: typeof body & Readonly<{ mentions?: readonly SentMention[] }>) =>
        how === 'first'
          ? client['interrupt-input'](whole)
          : client['send-input'](how === 'after' ? { ...whole, afterRun: 'yes' } : whole)
      if (mentions === undefined) return send(body)
      const answer = await send({ ...body, mentions })
      const isKnownNotSent = answer.outcome === 'unavailable'
      return isKnownNotSent && mentions.every(({ by }) => by === 'interface') ? send(body) : answer
    }).then(answer => ({ kind: 'send-answered', session, acceptId, answer })),
  'query-send-input': ({ session, acceptId }, { client, tenant }) =>
    notSent(() => client['query-send-input']({ tenant, session, acceptId })).then(answer => ({
      kind: 'send-confirmed',
      session,
      acceptId,
      answer,
    })),
  'cancel-run': ({ session, run, controlId, urgency }, { client, tenant }) =>
    notSent(() => client['cancel-run']({ tenant, session, run, controlId, urgency })).then(
      answer => ({ kind: 'cancel-answered', session, controlId, answer }),
    ),
  'read-history': ({ session, token, request }, peer) =>
    notSent(() => readHistory(peer, session, request)).then(answer => ({
      kind: 'history-read',
      session,
      token,
      answer,
    })),
  'read-older': ({ session, token, request, toward = null }, peer) =>
    notSent(() =>
      readTowardAsOnePage(request, toward, further => readHistory(peer, session, further)),
    ).then(answer => ({
      kind: 'older-read',
      session,
      token,
      answer,
    })),
  'read-waiting': ({ session, token }, { client, tenant }) =>
    notSent(() => client['read-waiting']({ tenant, session })).then(answer => ({
      kind: 'waiting-read',
      session,
      token,
      answer,
    })),
  'retry-run': ({ session, run, controlId }, { client, tenant }) =>
    notSent(() => client['retry-run']({ tenant, session, run, controlId })).then(answer => ({
      kind: 'retry-answered',
      session,
      controlId,
      answer,
    })),
}

const NO_OUTBOX: Outbox = {
  sent: () => undefined,
  leaving: async () => undefined,
  answered: () => undefined,
  found: () => undefined,
  taken: () => undefined,
  resent: () => undefined,
  putBack: () => false,
  underWay: async () => [],
}

function shownUnderWay(held: UnderWay, messageId: string): PendingInput {
  const { acceptId, inputId, words, attachments, why, isOut, isUnsure } = held
  const mentions = held.mentions ?? mentionsIn(words, () => false)
  return {
    acceptId,
    inputId,
    messageId,
    text: words.text,
    attachments,
    ...(mentions.length === 0 ? {} : { mentions }),
    status: why !== undefined ? 'refused' : isOut ? 'sending' : 'confirming',
    notice: why === undefined ? null : { kind: 'refused', text: why },
    ...(isUnsure ? { isUnsure } : {}),
  }
}

export class SessionDriver {
  #state: Workspace = INITIAL_WORKSPACE
  readonly #listeners = new Set<() => void>()
  readonly #observations = new Map<number, AbortController>()
  readonly #timers = new Set<() => void>()
  readonly #deps: Required<SessionDriverDeps>
  readonly #saying = new Set<() => void>()
  readonly #told = new Set<ListNews>()
  readonly #resting = new Set<ListNews>()
  #disposed = false

  constructor(deps: SessionDriverDeps) {
    this.#deps = {
      newId: () => crypto.randomUUID(),
      newPlace: () => ({}),
      together: async () => ({ kind: 'refused', places: [], text: '现在做不到' }),
      leftOut: () => undefined,
      created: () => undefined,
      outbox: NO_OUTBOX,
      schedule: (run, delayMs) => {
        const timer = setTimeout(run, delayMs)
        return () => clearTimeout(timer)
      },
      ...deps,
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  getState = (): Workspace => this.#state

  loadList(): void {
    this.dispatch({ kind: 'list-load' })
  }

  /** The person came back to the window: the first page is read, once for the burst of focus and visibility. */
  cameBack(): void {
    this.#readSoon('list-back')
  }

  listChanged(): void {
    this.#readSoon('list-changed')
  }

  #readSoon(kind: ListNews): void {
    if (this.#disposed || this.#told.has(kind)) return
    this.#told.add(kind)
    if (!this.#resting.has(kind)) this.#later(() => this.#readNow(kind), GATHER_MS)
  }

  #readNow(kind: ListNews): void {
    this.#told.delete(kind)
    this.#resting.add(kind)
    this.#later(() => {
      this.#resting.delete(kind)
      if (this.#told.has(kind)) this.#readNow(kind)
    }, BACK_SETTLE_MS)
    this.dispatch({ kind })
  }

  #later(run: () => void, delayMs: number): void {
    const cancel = this.#deps.schedule(() => {
      this.#timers.delete(cancel)
      run()
    }, delayMs)
    this.#timers.add(cancel)
  }

  loadMoreSessions(): void {
    this.dispatch({ kind: 'list-more', within: this.#state.narrowed?.workspace })
  }

  narrowList(workspace: string | null): void {
    this.dispatch({ kind: 'list-narrow', workspace })
  }

  openSession(session: string): void {
    this.dispatch({ kind: 'open-session', session })
  }

  loadOlder(session: string, toward: Toward = null): void {
    this.dispatch({ kind: 'older-wanted', session, toward })
  }

  createSession({ place, ...choice }: NewSession = {}): void {
    const createCallId = this.#deps.newId()
    const start = place === undefined ? this.#deps.newPlace() : (place ?? {})
    this.dispatch({ kind: 'create', createCallId, ...choice, ...start })
  }

  confirmCreate(): void {
    this.dispatch({ kind: 'create-confirm' })
  }

  async send({ words, attachments = [], ...rest }: Outgoing): Promise<void> {
    const { text } = words
    const open = this.#state.session
    if (open.kind !== 'open' || (text.trim().length === 0 && attachments.length === 0)) return
    const { session } = open
    const { outbox, newId } = this.#deps
    const ids = { inputId: newId(), acceptId: newId() }
    outbox.sent(session, { ...ids, words, attachments, ...rest })
    const messageId = await userMessageId(ids.inputId)
    this.dispatch({ kind: 'send', session, text, attachments, ...rest, ...ids, messageId })
    if (!this.#isUnderWay(ids.acceptId)) outbox.putBack(session, ids.acceptId, { why: null })
  }

  #isUnderWay(acceptId: string): boolean {
    const { session } = this.#state
    return session.kind === 'open' && session.inputs.some(input => input.acceptId === acceptId)
  }

  /** Hands words, and what is attached to them, to a session in one step, and answers once with how they ended. */
  async say(
    target: SayTarget,
    text: string,
    attachments: readonly UserAttachment[] = [],
  ): Promise<SayAnswer> {
    if (text.trim().length === 0 && attachments.length === 0)
      return { kind: 'failed', reason: NO_WORDS }
    const inputId = this.#deps.newId()
    const messageId = await userMessageId(inputId)
    if (this.#disposed) return { kind: 'failed', reason: GONE }
    const to: SayTo =
      target.kind === 'new'
        ? { kind: 'new', createCallId: this.#deps.newId(), ...this.#deps.newPlace() }
        : target
    if (sayBlocked(this.#state.session, to)) return { kind: 'failed', reason: BUSY }
    const said: Said = { to, acceptId: this.#deps.newId(), inputId, messageId }
    const words: Words = { text, acceptId: said.acceptId, inputId, messageId }
    this.dispatch({
      kind: 'say',
      to,
      words: attachments.length === 0 ? words : { ...words, attachments },
    })
    return this.#fateOf(said)
  }

  #fateOf(said: Said): Promise<SayAnswer> {
    return new Promise(resolve => {
      const look = (): void => {
        const fate = this.#disposed
          ? { kind: 'unknown' as const }
          : sayFate(this.#state.session, said)
        if (fate === null) return
        this.#saying.delete(look)
        resolve(fate)
      }
      this.#saying.add(look)
      look()
    })
  }

  /** Where one input of a session went, read once; a call that did not leave answers unavailable. */
  readInputFate(session: string, inputId: string): Promise<FateAnswer> {
    const { client, tenant } = this.#deps
    return notSent(() => client['read-input-fate']({ tenant, session, inputId }))
  }

  findMentions(
    session: string,
    asked: Omit<MentionQuery, 'tenant' | 'session'>,
  ): Promise<MentionsAnswer> {
    const { client, tenant } = this.#deps
    return notSent(() => client['search-mentions']({ tenant, session, ...asked }))
  }

  locateMention(session: string, at: LocateQuery['at']): Promise<LocatedAnswer> {
    const { client, tenant } = this.#deps
    return notSent(() => client['locate-mention']({ tenant, session, at }))
  }

  async touchedFile(
    session: string,
    file: Readonly<{ workspace: string; instance: string; path: string }>,
  ): Promise<boolean> {
    const { client, tenant } = this.#deps
    const answer = await notSent(() => client['read-touched-file']({ tenant, session, ...file }))
    return answer.outcome === 'succeeded' && answer.body.touched
  }

  async deliveredFiles(session: string): Promise<ListedFiles> {
    const { client, tenant } = this.#deps
    const answer = await notSent(() => client['list-delivered-files']({ tenant, session }))
    if (answer.outcome === 'succeeded') return listedFiles(answer.body.files)
    return answer.outcome === 'unavailable' || answer.outcome === 'basis-unavailable'
      ? 'unavailable'
      : 'refused'
  }

  async resend(acceptId: string): Promise<void> {
    const ids = { inputId: this.#deps.newId(), acceptId: this.#deps.newId() }
    const messageId = await userMessageId(ids.inputId)
    const { session } = this.#state
    if (!isUnsent(session, acceptId)) return
    this.#deps.outbox.resent(session.session, acceptId, ids)
    this.dispatch({ kind: 'resend', from: acceptId, ...ids, messageId })
  }

  async sendAgain(acceptId: string): Promise<void> {
    const { session } = this.#state
    if (session.kind !== 'open') return
    const held = await this.#deps.outbox.underWay(session.session)
    const { seen, how } = held.find(each => each.acceptId === acceptId) ?? {}
    this.dispatch({
      kind: 'send-again',
      acceptId,
      ...(seen === undefined ? {} : { seen }),
      ...(how === undefined ? {} : { how }),
    })
  }

  takeBack(acceptId: string): void {
    const { session } = this.#state
    if (session.kind !== 'open') return
    const { outbox } = this.#deps
    if (outbox.putBack(session.session, acceptId, { why: null, isUnsure: true }))
      this.dispatch({ kind: 'take-back', acceptId })
  }

  cancel(urgency: Urgency = 'graceful'): void {
    this.dispatch({ kind: 'cancel', controlId: this.#deps.newId(), urgency })
  }

  retry(): void {
    this.dispatch({ kind: 'retry', controlId: this.#deps.newId() })
  }

  backInTouch(): void {
    this.dispatch({ kind: 'back-in-touch' })
  }

  dispose(): void {
    this.#disposed = true
    for (const look of Array.from(this.#saying)) look()
    for (const controller of this.#observations.values()) controller.abort()
    this.#observations.clear()
    for (const cancel of this.#timers) cancel()
    this.#timers.clear()
    this.#listeners.clear()
  }

  dispatch(event: WorkspaceEvent): void {
    this.#account(event)
    if (this.#disposed) return
    const next = stepWorkspace(this.#state, event)
    const changed = next.workspace !== this.#state
    const { session: was } = this.#state
    this.#state = next.workspace
    const { session: now } = this.#state
    if (was.kind === 'creating' && now.kind === 'open') {
      if (was.choice.leftOut !== undefined) this.#deps.leftOut(now.session, was.choice)
      this.#deps.created(now.session)
    }
    if (now.kind === 'open') this.#follow(was, now)
    for (const effect of next.effects) this.#run(effect)
    if (!changed) return
    for (const listener of this.#listeners) listener()
    for (const look of Array.from(this.#saying)) look()
  }

  #account(event: WorkspaceEvent): void {
    const { outbox } = this.#deps
    if (event.kind === 'send-answered') outbox.answered(event.session, event.acceptId, event.answer)
    if (event.kind === 'send-confirmed') outbox.found(event.session, event.acceptId, event.answer)
  }

  #follow(was: State, { session, inputs, content }: Open): void {
    if (was.kind !== 'open' || was.session !== session) return void this.#takeUp(session)
    if (was.inputs === inputs || was.content === content) return
    const committed = committedMessages(content)
    for (const { acceptId, messageId } of was.inputs)
      if (committed.has(messageId)) this.#deps.outbox.taken(session, acceptId)
  }

  async #takeUp(session: string): Promise<void> {
    const { outbox } = this.#deps
    const messageIds = new Map<string, string>()
    for (const { inputId } of await outbox.underWay(session))
      messageIds.set(inputId, await userMessageId(inputId))
    if (messageIds.size === 0) return
    const inputs = (await outbox.underWay(session)).flatMap(held => {
      const messageId = messageIds.get(held.inputId)
      return messageId === undefined ? [] : [shownUnderWay(held, messageId)]
    })
    this.dispatch({ kind: 'under-way', session, inputs })
    const now = this.#state.session
    if (now.kind !== 'open' || now.session !== session) return
    const committed = committedMessages(now.content)
    for (const { acceptId, messageId } of inputs)
      if (committed.has(messageId)) outbox.taken(session, acceptId)
  }

  #run(effect: WorkspaceEffect): void {
    switch (effect.kind) {
      case 'observe':
        void this.#observe(effect.session, effect.generation)
        return
      case 'stop-observing':
        this.#observations.get(effect.generation)?.abort()
        this.#observations.delete(effect.generation)
        return
      case 'reconnect-later':
        this.#reconnectLater(effect)
        return
      default: {
        const call = CALLS[effect.kind] as (
          effect: CallEffect,
          peer: Peer,
        ) => Promise<WorkspaceEvent>
        void call(effect, this.#deps).then(event => this.dispatch(event))
      }
    }
  }

  #reconnectLater({
    session,
    generation,
    delayMs,
  }: Extract<WorkspaceEffect, { kind: 'reconnect-later' }>): void {
    const cancel = this.#deps.schedule(() => {
      this.#timers.delete(cancel)
      this.dispatch({ kind: 'reconnect-due', session, generation })
    }, delayMs)
    this.#timers.add(cancel)
  }

  async #observe(session: string, generation: number): Promise<void> {
    const controller = new AbortController()
    this.#observations.set(generation, controller)
    const frames = this.#deps.client.observe['observe-session'](
      { tenant: this.#deps.tenant, session },
      { signal: controller.signal },
    )
    const joining = snapshotParts()
    try {
      for (;;) {
        const next = await frames.next()
        if (next.done === true) {
          this.dispatch({ kind: 'observation-ended', session, generation, end: next.value })
          return
        }
        const frame = joining(next.value)
        if (frame !== null) this.dispatch({ kind: 'frame', session, generation, frame })
      }
    } catch {
      this.dispatch({ kind: 'observation-ended', session, generation, end: { kind: 'uncertain' } })
    } finally {
      if (this.#observations.get(generation) === controller) this.#observations.delete(generation)
    }
  }
}
