import { randomUUID } from 'node:crypto'
import type { Context, Hono } from 'hono'
import {
  isPlayed,
  MEDIA,
  MEDIA_PART_BYTES,
  type PartAnswer,
  type PartAsk,
} from '../shared/media-path.ts'
import { WINDOW_STAMP } from '../shared/window-stamp.ts'
import type { CookieLogin } from './login-cookie.ts'

export const MEDIA_ASKS_AT_ONCE = 16
export const MEDIA_ANSWER_MS = 20_000
const FATES_KEPT = 64

type Env = { Variables: { login: CookieLogin | undefined } }

/** Who asks, or answers: the login of the request's cookie, and the window it came from where the host tells it. */
type Asker = Readonly<{ proof: string; window: string | undefined }>
type Outcome = PartAnswer | Readonly<{ kind: 'busy' | 'late' | 'gone' }>
type Waiting = PartAsk &
  Readonly<{ page: string; asker: Asker; settle: (outcome: Outcome) => void }>

type Fate = Readonly<{ asked: number; proof: string; last: Outcome['kind'] }>

export type MediaPages = Readonly<{
  /** Puts an ask on the event stream of a page; false while the page has none. */
  ask(page: string, ask: PartAsk): boolean
  readBody(request: Request, most: number): Promise<Uint8Array>
}>

export type MediaRoutes = Readonly<{ pageLeft(page: string): void }>

const plain = (status: number, headers: Readonly<Record<string, string>> = {}): Response =>
  new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } })

const STATUS = { none: 404, gone: 404, busy: 503, late: 504 } as const

/** Only a player of this origin: not a tab the address was opened in, not a script, not a page of another origin. */
function isPlayer(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site')
  const dest = headers.get('sec-fetch-dest')
  return (
    (site === null || site === 'same-origin') &&
    (dest === null || dest === 'audio' || dest === 'video')
  )
}

/** The first part of the range asked for. A player goes on from where an answer ended. */
function rangeOf(header: string | undefined): Readonly<{ from: number; to: number }> | null {
  const [, first, last = ''] = /^bytes=(\d{1,15})-(\d{0,15})$/u.exec(header ?? '') ?? []
  if (first === undefined) return null
  const from = Number(first)
  const to = Math.min(last === '' ? Infinity : Number(last) + 1, from + MEDIA_PART_BYTES)
  return to > from ? { from, to } : null
}

const count = (text: string | undefined): number | null =>
  text !== undefined && /^\d{1,15}$/u.test(text) ? Number(text) : null

function answerOf(c: Context<Env>, { from, to }: PartAsk, bytes: Uint8Array): PartAnswer | null {
  const kind = c.req.query('kind')
  if (kind === 'none') return { kind }
  const total = count(c.req.query('total'))
  const mediaType = c.req.query('type') ?? ''
  if (total === null) return null
  if (kind === 'past') return from >= total ? { kind, total } : null
  return kind === 'part' &&
    isPlayed(mediaType) &&
    bytes.byteLength > 0 &&
    bytes.byteLength === Math.min(to, total) - from
    ? { kind, bytes, total, mediaType }
    : null
}

function responseOf(outcome: Outcome, { from }: PartAsk): Response {
  if (outcome.kind === 'past') return plain(416, { 'content-range': `bytes */${outcome.total}` })
  if (outcome.kind !== 'part') return plain(STATUS[outcome.kind])
  const { bytes, total, mediaType } = outcome
  return new Response(new Uint8Array(bytes), {
    status: 206,
    headers: {
      'content-type': mediaType,
      'content-length': String(bytes.byteLength),
      'content-range': `bytes ${from}-${from + bytes.byteLength - 1}/${total}`,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    },
  })
}

const askerOf = (c: Context<Env>): Asker | null => {
  const login = c.get('login')
  return login === undefined
    ? null
    : { proof: login.proof, window: c.req.header(WINDOW_STAMP) ?? undefined }
}

const isSameAsker = (one: Asker, other: Asker): boolean =>
  one.proof === other.proof &&
  (one.window === undefined || other.window === undefined || one.window === other.window)

/** The addresses recordings are played from. The bytes are with the page: each request asks it for one part, and keeps none. */
export function mediaRoutes(
  app: Hono<Env>,
  pages: MediaPages,
  answerMs = MEDIA_ANSWER_MS,
): MediaRoutes {
  const waiting = new Map<string, Waiting>()
  const fates = new Map<string, Map<string, Fate>>()
  let asks = 0

  /** Of the part asked for last: the player is told no more than that it has none. */
  function note(page: string, id: string, fate: Fate): void {
    const own = fates.get(page) ?? new Map<string, Fate>()
    if ((own.get(id)?.asked ?? 0) > fate.asked) return
    own.delete(id)
    own.set(id, fate)
    for (const oldest of own.keys()) if (own.size > FATES_KEPT) own.delete(oldest)
    fates.set(page, own)
  }

  function asked(page: string, part: PartAsk, asker: Asker, signal: AbortSignal): Promise<Outcome> {
    const fate = { asked: (asks += 1), proof: asker.proof }
    return new Promise(resolve => {
      const mine = [...waiting.values()].filter(each => each.page === page)
      if (mine.length >= MEDIA_ASKS_AT_ONCE) {
        note(page, part.id, { ...fate, last: 'busy' })
        return resolve({ kind: 'busy' })
      }
      const settle = (outcome: Outcome): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', left)
        if (!waiting.delete(part.ask)) return
        if (outcome.kind !== 'gone') note(page, part.id, { ...fate, last: outcome.kind })
        resolve(outcome)
      }
      const left = (): void => settle({ kind: 'gone' })
      const timer = setTimeout(() => settle({ kind: 'late' }), answerMs)
      waiting.set(part.ask, { ...part, page, asker, settle })
      signal.addEventListener('abort', left, { once: true })
      if (signal.aborted || !pages.ask(page, part)) left()
    })
  }

  app.get(`${MEDIA}:page/:id`, async c => {
    const asker = askerOf(c)
    if (asker === null) return plain(401)
    if (!isPlayer(c.req.raw.headers)) return plain(403)
    const range = rangeOf(c.req.header('range'))
    if (range === null) return plain(416)
    const { page, id } = c.req.param()
    const part = { id, ask: randomUUID(), ...range }
    return responseOf(await asked(page, part, asker, c.req.raw.signal), part)
  })

  app.post(`${MEDIA}:page/:id`, c => {
    const { page, id } = c.req.param()
    const fate = fates.get(page)?.get(id)
    const isTheirs = fate !== undefined && fate.proof === askerOf(c)?.proof
    return c.json({ last: isTheirs ? fate.last : null }, 200, { 'cache-control': 'no-store' })
  })

  app.post(`${MEDIA}:page/:id/:ask`, async c => {
    const { page, id, ask } = c.req.param()
    const held = waiting.get(ask)
    if (held === undefined || held.page !== page || held.id !== id) return plain(404)
    const asker = askerOf(c)
    if (asker === null || !isSameAsker(held.asker, asker)) {
      held.settle({ kind: 'none' })
      return plain(403)
    }
    const bytes = await pages.readBody(c.req.raw, held.to - held.from)
    const answer = answerOf(c, held, bytes)
    held.settle(answer ?? { kind: 'none' })
    return plain(answer === null ? 400 : 204)
  })

  return {
    pageLeft(page) {
      fates.delete(page)
      for (const each of Array.from(waiting.values()))
        if (each.page === page) each.settle({ kind: 'gone' })
    },
  }
}
