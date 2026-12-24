import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import {
  VIEW_MARK,
  VIEW_PAGES,
  VIEW_PARTS,
  VIEW_STRUCTURE,
  VIEW_THREW,
  type ViewAsked,
  type ViewLook,
  type ViewMark,
  type ViewPage,
  type ViewStep,
  type ViewTryoutReason,
} from '../../shared/view.ts'
import type { PageFloor } from './floor.ts'
import type { ShellState } from './state.ts'
import type { TenantTexts } from './tenant-text.ts'

/** What the drawing page knows at one moment. `settled` is true once everything the tenant loads has had an outcome. */
export type ViewFacts = Readonly<{
  signedIn: boolean
  pages: readonly ViewPage[]
  drawn: boolean
  settled: boolean
  worn: string | undefined
  fellBack: boolean
}>

/** Nothing is said before everything the tenant loads has settled: a page may still be about to start reading. */
export function judgeView(view: ViewAsked, facts: ViewFacts): ViewMark | undefined {
  if (facts.fellBack) return 'no-skin'
  if (!facts.settled) return undefined
  const wanted = view.look.kind === 'skin' ? view.look.name : undefined
  if (!facts.pages.some(page => page.id === view.page)) return 'no-page'
  if (facts.worn !== wanted) return 'no-skin'
  return facts.signedIn && facts.drawn ? 'ready' : undefined
}

export const VIEWING = 'shell-viewing'

export function memoryStorage(): Storage {
  const kept = new Map<string, string>()
  return {
    get length() {
      return kept.size
    },
    clear: () => kept.clear(),
    getItem: key => kept.get(key) ?? null,
    key: index => [...kept.keys()][index] ?? null,
    removeItem: key => void kept.delete(key),
    setItem: (key, value) => void kept.set(key, String(value)),
  }
}

/** The look the request names, for whichever tenant; a different choice written back means it could not be worn. */
export function viewLooks(look: ViewLook, fellBack: () => void): TenantTexts {
  const text = JSON.stringify(
    look.kind === 'skin' ? { kind: 'named', name: look.name } : { kind: 'builtin' },
  )
  return {
    read: () => text,
    write: (_tenant, written) => {
      if (written !== text) fellBack()
    },
  }
}

const POLL_MS = 50
/** How long the page must not change, nor be so busy that a look comes late, with nothing on it saying it is loading. */
export const REST_MS = 300
const STEP_REST_MS = 120
const LATE_MS = 3 * POLL_MS
const STEP_SETTLE_MS = 5_000
const clock = (): number =>
  /* wall-clock: operation-timing -- how long the drawing page has been still or busy; compared only with itself */ performance.now()
const LOADING = '.omne-loading-state, [aria-busy="true"]'
const UNSEEN = '[hidden], [inert]'

export function shownPageReady(doc: Document, pageId: string): boolean {
  const page = doc.querySelector(`section[data-page="${CSS.escape(pageId)}"]:not([hidden])`)
  if (page === null || page.childElementCount === 0) return false
  return [...page.querySelectorAll(LOADING)].every(mark => mark.closest(UNSEEN) !== null)
}

export type ViewTryoutOutcome =
  | Readonly<{ kind: 'done'; threw?: string }>
  | Readonly<{ kind: 'refused'; reason: ViewTryoutReason; parts?: readonly string[] }>
  | Readonly<{ kind: 'not-settled' }>

export type ViewReading = Readonly<{
  waitFor(until: NonNullable<ViewAsked['until']>, signal: AbortSignal): Promise<boolean>
  drawn(part: string | undefined, page: string, signal: AbortSignal): unknown
  act?(
    steps: readonly ViewStep[],
    options: Readonly<{
      signal: AbortSignal
      settle: (signal: AbortSignal) => Promise<boolean>
    }>,
  ): Promise<ViewTryoutOutcome>
}>

function waitRest(root: HTMLElement, pageId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const start = clock()
    let changed = start
    const observer = new MutationObserver(() => {
      changed = clock()
    })
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    const finish = (ok: boolean): void => {
      clearInterval(timer)
      observer.disconnect()
      signal.removeEventListener('abort', onAbort)
      resolve(ok)
    }
    const onAbort = (): void => finish(false)
    signal.addEventListener('abort', onAbort, { once: true })
    const timer = setInterval(() => {
      const now = clock()
      if (shownPageReady(root.ownerDocument, pageId) && now - changed >= STEP_REST_MS) finish(true)
      else if (now - start >= STEP_SETTLE_MS) finish(false)
    }, POLL_MS)
  })
}

async function told(
  view: ViewAsked,
  root: HTMLElement,
  reading: ViewReading | undefined,
  signal: AbortSignal,
): Promise<void> {
  if (reading !== undefined) {
    if (view.steps !== undefined) {
      if (reading.act === undefined) {
        root.setAttribute(VIEW_MARK, 'unsupported')
        return
      }
      const outcome = await reading.act(view.steps, {
        signal,
        settle: stepSignal => waitRest(root, view.page, stepSignal),
      })
      if (outcome.kind === 'not-settled') {
        root.setAttribute(VIEW_MARK, 'not-settled')
        return
      }
      if (outcome.kind === 'refused') {
        if (outcome.parts !== undefined)
          root.setAttribute(VIEW_PARTS, JSON.stringify(outcome.parts))
        root.setAttribute(VIEW_MARK, outcome.reason)
        return
      }
      if (outcome.threw !== undefined) root.setAttribute(VIEW_THREW, outcome.threw)
    }
    if (view.until !== undefined) await reading.waitFor(view.until, signal)
    const drawn = await reading.drawn(view.part, view.page, signal)
    root.setAttribute(VIEW_STRUCTURE, JSON.stringify(drawn))
  }
  root.setAttribute(VIEW_MARK, 'ready')
}

/** Tells the window how the drawing went, once, on the root element; it reads the facts until they answer. */
export function viewWatch(
  input: Readonly<{
    view: ViewAsked
    state: ShellState
    floor: PageFloor
    fellBack: () => boolean
    root: HTMLElement
    reading?: ViewReading
  }>,
) {
  const { view, state, floor, root } = input
  let changed = clock()
  let looked = changed
  const changes = new MutationObserver(() => {
    changed = clock()
  })
  const atRest = (): boolean => {
    const now = clock()
    if (now - looked > LATE_MS) changed = now
    looked = now
    return shownPageReady(root.ownerDocument, view.page) && now - changed >= REST_MS
  }
  return defineUiModule({
    name: 'page-view',
    needs: {},
    apply(shell) {
      let settled = false
      changes.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      })
      const stopOutcomes = floor.outcomes(() => {
        settled = true
      })
      const timer = setInterval(() => {
        const pages = state.slots.items('pages').map(({ id, title }) => ({ id, title }))
        const mark = judgeView(view, {
          signedIn: shell.login.state() === 'signed-in',
          pages,
          drawn: atRest(),
          settled,
          worn: shell.look(),
          fellBack: input.fellBack(),
        })
        if (mark === undefined) return
        clearInterval(timer)
        changes.disconnect()
        if (mark === 'no-page') root.setAttribute(VIEW_PAGES, JSON.stringify(pages))
        if (mark !== 'ready') return root.setAttribute(VIEW_MARK, mark)
        void told(view, root, input.reading, stop.signal)
      }, POLL_MS)
      const stop = new AbortController()
      return () => {
        clearInterval(timer)
        changes.disconnect()
        stopOutcomes()
        stop.abort()
      }
    },
  })
}
