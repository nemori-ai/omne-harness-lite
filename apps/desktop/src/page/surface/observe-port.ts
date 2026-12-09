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

export type ObservePort = Readonly<{
  watch(why: string): Promise<Readonly<{ kind: 'lent'; lend: string }> | ObserveAnswer>
  frame(lend: string): Promise<ObserveAnswer>
  pause(lend: string): Promise<ObserveAnswer>
  resume(lend: string): Promise<ObserveAnswer>
  release(lend: string): Promise<ObserveAnswer>
  now(): Promise<number>
}>

export const OBSERVE_TELLS: Readonly<Record<string, string>> = {
  watch:
    'watch(why) asks the person to pick a window; answers { kind: "lent", lend } at once, before they pick, or why there is no lend at all',
  frame:
    'frame(lend) answers the next frame { kind: "frame", picture, pixels, scale, bounds, takenAt, covering, pointer }, or why there is none',
  pause: 'pause(lend) stops the frames; what the person paused only the person starts again',
  resume: 'resume(lend) starts them again',
  release: 'release(lend) ends this lend and takes the mark down',
  now: 'now() reads this application monotonic clock, the one takenAt is on',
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

export function observePort(fetcher: Fetcher = (input, init) => fetch(input, init)): ObservePort {
  const call = async (what: string, lend: string): Promise<ObserveAnswer> =>
    answerOf(await fetcher(`${ROUTE}/${what}?lend=${encodeURIComponent(lend)}`, { method: 'POST' }))
  return {
    async watch(why) {
      const answer = await fetcher(`${ROUTE}/watch`, {
        method: 'POST',
        body: JSON.stringify({ why }),
      })
      const told = (await answer.json()) as Readonly<{ lend?: string; kind?: string }>
      return typeof told.lend === 'string'
        ? { kind: 'lent', lend: told.lend }
        : (told as ObserveAnswer)
    },
    async frame(lend) {
      return answerOf(await fetcher(`${ROUTE}/frame?lend=${encodeURIComponent(lend)}`))
    },
    pause: lend => call('pause', lend),
    resume: lend => call('resume', lend),
    release: lend => call('release', lend),
    async now() {
      const answer = (await (await fetcher(`${ROUTE}/now`)).json()) as Readonly<{ now: number }>
      return answer.now
    },
  }
}
