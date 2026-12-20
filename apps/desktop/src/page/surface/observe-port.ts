/** The observation port this application lends to the code of plugins: it names no target and reads no window. */
export type ObserveFrame = Readonly<{
  kind: 'frame'
  picture: Blob
  pixels: Readonly<{ width: number; height: number }>
  scale: number
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>
  takenAt: number
  covering: readonly Readonly<{ x: number; y: number; width: number; height: number }>[]
  pointer: readonly (
    | Readonly<{ at: number; x: number; y: number }>
    | Readonly<{ at: number; outside: true }>
  )[]
}>

export type ObserveAnswer = ObserveFrame | Readonly<{ kind: string; why?: string }>

/** What the person picked: the window by the names they read it by, and whether they hold shift to pick another. */
export type ObserveSettled = Readonly<{
  kind: 'watching' | 'paused'
  app: string
  title: string
  more: boolean
}>

export type ObservePort = Readonly<{
  watch(why: string): Promise<Readonly<{ kind: 'lent'; lend: string }> | ObserveAnswer>
  settled(lend: string): Promise<ObserveSettled | ObserveAnswer>
  frame(lend: string): Promise<ObserveAnswer>
  pause(lend: string): Promise<ObserveAnswer>
  resume(lend: string): Promise<ObserveAnswer>
  release(lend: string): Promise<ObserveAnswer>
  point(lend: string, at: Readonly<{ x: number; y: number }>, words: string): Promise<ObserveAnswer>
  now(): Promise<number>
}>

const text = { kind: 'text' } as const
const NOTHING = { kind: 'object', fields: {} } as const
const LEND = { kind: 'object', fields: { lend: { shape: text } } } as const

export const OBSERVE_METHODS: Readonly<
  Record<
    string,
    Readonly<{ takes: Readonly<Record<string, unknown>>; answers: string; says?: string }>
  >
> = {
  watch: {
    takes: { kind: 'object', fields: { why: { shape: text } } },
    answers: '{ kind: "lent", lend } at once, before they pick, or why there is no lend at all',
    says: 'asks the person to click a window on the screen',
  },
  settled: {
    takes: LEND,
    answers: '{ kind: "watching", app, title, more }, or { kind: "ended", why }',
    says: 'waits for the pick; more is true when they held shift to pick another: call watch again at once and the picking stays open',
  },
  frame: {
    takes: LEND,
    answers:
      'the next frame { kind: "frame", picture, pixels, scale, bounds, takenAt, covering, pointer }, or why there is none',
  },
  pause: {
    takes: LEND,
    answers: 'nothing',
    says: 'stops the frames; what the person paused only the person starts again',
  },
  resume: { takes: LEND, answers: 'nothing', says: 'starts them again' },
  release: { takes: LEND, answers: 'nothing', says: 'ends this lend and takes the mark down' },
  point: {
    takes: {
      kind: 'object',
      fields: {
        lend: { shape: text },
        at: {
          shape: {
            kind: 'object',
            fields: { x: { shape: { kind: 'number' } }, y: { shape: { kind: 'number' } } },
          },
          says: 'fractions of the window from its top left',
        },
        words: { shape: text, says: 'a short label' },
      },
    },
    answers: 'nothing',
    says: 'draws a mark where you point, so the person sees which thing you mean; drawn only while the window is watched',
  },
  now: {
    takes: NOTHING,
    answers: 'this application monotonic clock, the one takenAt is on',
  },
}

const ROUTE = '/device/observe'

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

const rect = (text: string | null) => {
  const [x = 0, y = 0, width = 0, height = 0] = (text ?? '').split(',').map(Number)
  return { x, y, width, height }
}

const read = (text: string | null, fallback: unknown): unknown => {
  try {
    return text === null ? fallback : JSON.parse(text)
  } catch {
    return fallback
  }
}

async function answerOf(response: Response): Promise<ObserveAnswer> {
  if (response.headers.get('content-type') !== 'image/png')
    return (await response.json()) as ObserveAnswer
  const [width = 0, height = 0] = (response.headers.get('x-omne-pixels') ?? '')
    .split(',')
    .map(Number)
  return {
    kind: 'frame',
    picture: await response.blob(),
    pixels: { width, height },
    scale: Number(response.headers.get('x-omne-scale') ?? 1),
    bounds: rect(response.headers.get('x-omne-bounds')),
    takenAt: Number(response.headers.get('x-omne-taken-at') ?? 0),
    covering: read(response.headers.get('x-omne-covering'), []) as ObserveFrame['covering'],
    pointer: read(response.headers.get('x-omne-pointer'), []) as ObserveFrame['pointer'],
  }
}

const ends = new WeakMap<object, () => void>()

/** Ends what one made port still holds: the plugin it was made for is no longer loaded. */
export function endObservePort(made: unknown): void {
  if (typeof made === 'object' && made !== null) ends.get(made)?.()
}

export function observePort(fetcher: Fetcher = (input, init) => fetch(input, init)): ObservePort {
  const held = new Set<string>()
  // What says these lends are this borrower's. A lend named with anyone else's token is answered as no lend.
  let mine: Promise<string> | undefined
  let got: string | undefined
  const token = async (): Promise<string> => {
    if (got !== undefined) return got
    mine ??= fetcher(`${ROUTE}/token`, { method: 'POST' })
      .then(answer => answer.json() as Promise<Readonly<{ token?: string }>>)
      .then(told => told.token ?? '')
      .catch(() => '')
    const resolved = await mine
    if (resolved === '') mine = undefined
    else got = resolved
    return resolved
  }
  const at = (what: string, lend: string, as: string) =>
    `${ROUTE}/${what}?lend=${encodeURIComponent(lend)}&as=${encodeURIComponent(as)}`
  // Once the token is in hand the call goes out now, not a tick later: `unmake` lets go of every lend while the
  // page may be on its way out, and a release put off until after it is gone never happens.
  const about = (what: string, lend: string): string | Promise<string> =>
    got === undefined ? token().then(as => at(what, lend, as)) : at(what, lend, got)
  const call = async (what: string, lend: string): Promise<ObserveAnswer> => {
    const where = about(what, lend)
    return answerOf(
      await (typeof where === 'string'
        ? fetcher(where, { method: 'POST' })
        : fetcher(await where, { method: 'POST' })),
    )
  }
  const port: ObservePort = {
    async watch(why) {
      const answer = await fetcher(`${ROUTE}/watch?as=${encodeURIComponent(await token())}`, {
        method: 'POST',
        body: JSON.stringify({ why }),
      })
      const told = (await answer.json()) as Readonly<{ lend?: string; kind?: string }>
      if (typeof told.lend !== 'string') return told as ObserveAnswer
      held.add(told.lend)
      return { kind: 'lent', lend: told.lend }
    },
    async settled(lend) {
      return (await (await fetcher(await about('settled', lend))).json()) as ObserveSettled
    },
    async frame(lend) {
      return answerOf(await fetcher(await about('frame', lend)))
    },
    pause: lend => call('pause', lend),
    resume: lend => call('resume', lend),
    release(lend) {
      held.delete(lend)
      return call('release', lend)
    },
    async point(lend, at, words) {
      return answerOf(
        await fetcher(await about('point', lend), {
          method: 'POST',
          body: JSON.stringify({ x: at.x, y: at.y, words }),
        }),
      )
    },
    async now() {
      const answer = (await (await fetcher(`${ROUTE}/now`)).json()) as Readonly<{ now: number }>
      return answer.now
    },
  }
  ends.set(port, () => {
    for (const lend of held) void port.release(lend).catch(() => undefined)
  })
  return port
}
