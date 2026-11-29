import type { FigureStore, Toast } from '@omne-harness/shell-contract'
import {
  DEVICE_PAGE_VERSION,
  DEVICE_PAGE_VERSION_CHOOSE,
  DEVICE_PAGE_VERSION_TOLD,
  pageNoticeText,
  type PageNotice,
  type PageVersionAnswer,
} from '../../shared/page-version.ts'

/** The told note that asks whether to switch to a new version of the page; pressing it opens the choice. */
export const PAGE_ASK_NOTE = 'page-version-ask'

export type PageAsk = Extract<PageNotice, { kind: 'ask' }>

export type PageAskStore = Readonly<{
  get(): PageAsk | undefined
  set(ask: PageAsk | undefined): void
  subscribe(listener: () => void): () => void
}>

export function createPageAskStore(): PageAskStore {
  let ask: PageAsk | undefined
  const listeners = new Set<() => void>()
  return {
    get: () => ask,
    set(next) {
      ask = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export async function choosePage(
  version: string,
  choice: 'now' | 'later',
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const body = JSON.stringify({ version, choice })
  const headers = { 'content-type': 'application/json' }
  const answer = await fetcher(DEVICE_PAGE_VERSION_CHOOSE, { method: 'POST', headers, body })
  return answer.ok
}

/** A turn is running, or words not sent sit in a text area: the page is not to be switched under the person. */
export function pageBusy(
  figure: Pick<FigureStore, 'merged'>,
  page: Pick<Document, 'querySelectorAll'>,
): boolean {
  if (figure.merged({ foreground: undefined, pages: [] }).doing !== 'idle') return true
  const fields = page.querySelectorAll<HTMLElement>('textarea, [contenteditable="true"]')
  return [...fields].some(field => {
    const value: unknown = (field as { value?: unknown }).value
    const words = typeof value === 'string' ? value : (field.textContent ?? '')
    return words.trim() !== ''
  })
}

const NOTE = 'page-version'
const OWNER = {}
const TRIES = 60
const TRY_MS = 500

type Deps = Readonly<{
  signedIn(): boolean
  /** Where a question about switching waits for the person to open it. */
  asking?: PageAskStore
  /** The line of the login gate. */
  gate(text: string): void
  told: Readonly<{ show(owner: object, toast: Toast): void; said(): { toast: Toast } | undefined }>
  fetcher?: typeof fetch
  wait?: (ms: number) => Promise<void>
}>

async function asked(fetcher: typeof fetch): Promise<PageVersionAnswer | undefined> {
  try {
    const answer = await fetcher(DEVICE_PAGE_VERSION)
    if (!answer.ok || !(answer.headers.get('content-type') ?? '').includes('json')) return undefined
    return (await answer.json()) as PageVersionAnswer
  } catch {
    return undefined
  }
}

/** Tells the person what the main process says of the page's version; it is answered once the person can read it. */
export async function tellPageVersion(deps: Deps): Promise<'told' | 'nothing' | 'no-room'> {
  const fetcher = deps.fetcher ?? fetch
  const wait = deps.wait ?? (ms => new Promise<void>(done => setTimeout(done, ms)))
  const notice = (await asked(fetcher))?.notice
  if (notice === undefined || notice === null) return 'nothing'
  // Nobody is asked while not signed in: the question waits for the next time.
  if (notice.kind === 'ask' && !deps.signedIn()) return 'nothing'
  const { title, body, tone } = pageNoticeText(notice)
  const id = notice.kind === 'ask' ? PAGE_ASK_NOTE : NOTE
  if (notice.kind === 'ask') deps.asking?.set(notice)
  for (let tried = 0; tried < TRIES; tried += 1) {
    if (!deps.signedIn()) deps.gate(body === undefined ? title : `${title}：${body}`)
    else deps.told.show(OWNER, { id, tone, title, ...(body === undefined ? {} : { body }) })
    if (!deps.signedIn() || deps.told.said()?.toast.id === id) {
      await fetcher(DEVICE_PAGE_VERSION_TOLD, { method: 'POST' }).catch(() => undefined)
      return 'told'
    }
    await wait(TRY_MS)
  }
  return 'no-room'
}
