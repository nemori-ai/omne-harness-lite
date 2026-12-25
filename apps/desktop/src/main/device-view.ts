import {
  DEVICE_VIEW,
  VIEW_MARK,
  VIEW_PAGES,
  VIEW_PARTS,
  VIEW_STRUCTURE,
  VIEW_THREW,
  viewAskedOf,
  viewPagesOf,
  viewQuery,
  type ViewAsked,
  type ViewCannot,
  type ViewPage,
  type ViewTryoutReason,
} from '../shared/view.ts'
import { TRYOUT_STEP_MS } from '@omne-harness/interface-protocol'
import type { LocalRoute } from './app-protocol.ts'
import { watchMount, type WatchedContents } from './page-mount.ts'

export type Shot = Readonly<{ png: Uint8Array<ArrayBuffer>; width: number; height: number }>

/** A window that is never shown: Electron's in the application, a stand-in in a test. */
export type LookWindow = Readonly<{
  contents: WatchedContents
  /** Starts loading the page with this query; the watch is armed before. */
  load(query: string): void
  capture(width: number, height: number): Promise<Shot>
  close(): void
}>

export type DeviceViewDeps = Readonly<{
  /** A window of the content size asked for, in the session the application window uses; undefined where there can be none. */
  open(width: number, height: number): LookWindow | undefined
  /** From the start of the load to the page saying it is drawn. */
  deadlineMs: number
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}>

export type Looked =
  | (Readonly<{ kind: 'image'; structure?: unknown; threw?: string }> & Shot)
  | Readonly<{
      kind: 'cannot'
      reason: ViewCannot
      tryout?: ViewTryoutReason
      parts?: readonly string[]
      pages?: readonly ViewPage[]
    }>

const POLL_MS = 100
const attrScript = (attr: string) =>
  `document.documentElement.getAttribute(${JSON.stringify(attr)})`
const MARKED = attrScript(VIEW_MARK)
const STRUCTURED = attrScript(VIEW_STRUCTURE)
const PARTS_ATTR = attrScript(VIEW_PARTS)
const PAGES_ATTR = attrScript(VIEW_PAGES)
const THREW_ATTR = attrScript(VIEW_THREW)

async function jsonAttr(contents: WatchedContents, code: string): Promise<unknown> {
  const said: unknown = await contents.executeJavaScript(code)
  if (typeof said !== 'string') return undefined
  try {
    return JSON.parse(said) as unknown
  } catch {
    return undefined
  }
}

async function stringAttr(contents: WatchedContents, code: string): Promise<string | undefined> {
  const said: unknown = await contents.executeJavaScript(code)
  return typeof said === 'string' && said.length > 0 ? said : undefined
}

const SAID: ReadonlySet<unknown> = new Set([
  'no-page',
  'no-skin',
  'bad-mode',
  'not-settled',
  'unsupported',
])
const TRYOUT_SAID: ReadonlySet<unknown> = new Set(['not-yours', 'not-drawn'])

const cannot = (
  reason: ViewCannot,
  tryout?: ViewTryoutReason,
  parts?: readonly string[],
): Extract<Looked, { kind: 'cannot' }> => ({
  kind: 'cannot',
  reason,
  ...(tryout !== undefined ? { tryout } : {}),
  ...(parts !== undefined ? { parts } : {}),
})
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Opens a window for one request, waits for the page to say it is drawn, takes the picture and closes the window. */
export async function lookOnce(deps: DeviceViewDeps, asked: ViewAsked): Promise<Looked> {
  const { deadlineMs, pollMs = POLL_MS, now = Date.now, sleep = pause } = deps
  const askedMs = (asked.until?.seconds ?? 0) * 1_000 + (asked.steps?.length ?? 0) * TRYOUT_STEP_MS
  const limitMs = deadlineMs + askedMs
  const window = deps.open(asked.width, asked.height)
  if (window === undefined) return cannot('unsupported')
  try {
    const start = now()
    const mounting = watchMount(window.contents, deadlineMs)
    window.load(viewQuery(asked))
    if ((await mounting) !== 'mounted') return cannot('not-settled')
    for (;;) {
      const mark = await window.contents.executeJavaScript(MARKED)
      if (mark === 'ready') {
        const shot = await window.capture(asked.width, asked.height)
        const structure = await jsonAttr(window.contents, STRUCTURED)
        const threw =
          asked.steps === undefined ? undefined : await stringAttr(window.contents, THREW_ATTR)
        return {
          kind: 'image',
          ...shot,
          ...(structure === undefined ? {} : { structure }),
          ...(threw === undefined ? {} : { threw }),
        }
      }
      if (TRYOUT_SAID.has(mark)) {
        const rawParts = await jsonAttr(window.contents, PARTS_ATTR)
        const parts = Array.isArray(rawParts)
          ? rawParts.filter((each): each is string => typeof each === 'string')
          : undefined
        return cannot('unsupported', mark as ViewTryoutReason, parts)
      }
      if (mark === 'no-page') {
        const pages = viewPagesOf(await jsonAttr(window.contents, PAGES_ATTR))
        return { ...cannot('no-page'), ...(pages !== undefined ? { pages } : {}) }
      }
      if (SAID.has(mark)) return cannot(mark as ViewCannot)
      if (now() - start >= limitMs) return cannot('not-settled')
      await sleep(pollMs)
    }
  } finally {
    window.close()
  }
}

async function bodyOf(request: Request): Promise<unknown> {
  try {
    return JSON.parse(await request.text())
  } catch {
    return undefined
  }
}

const reasonOf = (looked: Extract<Looked, { kind: 'cannot' }>): Response =>
  new Response(
    JSON.stringify({
      reason: looked.reason,
      ...(looked.tryout !== undefined ? { tryout: looked.tryout } : {}),
      ...(looked.parts !== undefined ? { parts: looked.parts } : {}),
      ...(looked.pages !== undefined ? { pages: looked.pages } : {}),
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    },
  )

const pictureOf = ({
  png,
  width,
  height,
  structure,
  threw,
}: Shot & { structure?: unknown; threw?: string }): Response =>
  structure === undefined && threw === undefined
    ? pngOf({ png, width, height })
    : new Response(
        JSON.stringify({
          png: Buffer.from(png).toString('base64'),
          width,
          height,
          ...(structure !== undefined ? { structure } : {}),
          ...(threw !== undefined ? { threw } : {}),
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        },
      )

export const pngOf = ({ png, width, height }: Shot): Response =>
  new Response(png, {
    status: 200,
    headers: {
      'content-type': 'image/png',
      'cache-control': 'no-store',
      'x-omne-width': String(width),
      'x-omne-height': String(height),
    },
  })

/** `POST /device/view`: one window at a time; the others wait their turn in the order they came. */
export function deviceViewRoute(deps: DeviceViewDeps): LocalRoute {
  let turn: Promise<unknown> = Promise.resolve()
  return request => {
    if (new URL(request.url).pathname !== DEVICE_VIEW) return undefined
    if (request.method !== 'POST') return Promise.resolve(new Response(null, { status: 405 }))
    return (async () => {
      const asked = viewAskedOf(await bodyOf(request))
      if (asked === undefined) return reasonOf(cannot('bad-mode'))
      const mine = turn.then(() => lookOnce(deps, asked))
      turn = mine.catch(() => undefined)
      const looked = await mine
      return looked.kind === 'image' ? pictureOf(looked) : reasonOf(looked)
    })()
  }
}
