// Runs beside every frame in a world of its own: the page can neither see nor call any of this.
import type { PageScript } from '@omne-harness/browser-host-local/host-protocol'
import * as acts from './acts.ts'
import { introduce } from './frames.ts'
import { elementOf, nodeOf } from './nodes.ts'
import { besideThePerson } from './person.ts'
import * as read from './read.ts'
import { treeOf } from './tree.ts'
import { askedBy, BUSY_EVENT, COOKIE_EVENT, HELD_EVENT } from './words.ts'

type Items = Readonly<Record<string, string>>
type Start = {
  readonly sealed: boolean
  readonly sealing: string
  readonly seeds: Readonly<Record<string, Items>>
}
type Globals = {
  __omneStart?: Start
  __omne?: unknown
  readonly webkit: {
    readonly messageHandlers: { readonly omne: { postMessage(body: unknown): void } }
  }
}
const globals = globalThis as unknown as Globals
const tell = (body: Readonly<Record<string, unknown>>) =>
  globals.webkit.messageHandlers.omne.postMessage(body)

const start = globals.__omneStart ?? { sealed: true, sealing: '', seeds: {} }
delete globals.__omneStart
let sealed = start.sealed
const name = crypto.getRandomValues(new Uint32Array(4)).join('-')
const web = location.protocol === 'http:' || location.protocol === 'https:'

function fill(seed: Items): void {
  try {
    for (const [key, value] of Object.entries(seed))
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
  } catch {}
}

function storage(): Items {
  try {
    return { ...localStorage }
  } catch {
    return {}
  }
}

function seal(next: boolean): void {
  sealed = next
  document.dispatchEvent(new CustomEvent(start.sealing, { detail: sealed }))
}

const seed = web ? start.seeds[location.origin] : undefined
if (seed !== undefined) fill(seed)
document.addEventListener(askedBy(start.sealing), () => seal(sealed))
seal(sealed)
tell({ kind: 'hello', document: name })
introduce(name)
document.addEventListener('DOMContentLoaded', () => tell({ kind: 'ready' }))
const keep = () => {
  if (web) tell({ kind: 'storage', items: JSON.stringify(storage()) })
}
addEventListener('pagehide', () => {
  keep()
  tell({ kind: 'bye', document: name })
})
addEventListener('pageshow', event => {
  if (!event.persisted) return
  tell({ kind: 'hello', document: name })
  introduce(name)
})

const person = besideThePerson(tell, () => sealed)

// While sealed the pasteboard is not reached and the page's own listeners never run. A control that would open a window
// of the system never does: the person is asked where they watch.
const hold = (event: Event) => {
  event.preventDefault()
  event.stopImmediatePropagation()
}
for (const type of ['copy', 'cut', 'paste'] as const)
  addEventListener(
    type,
    event => {
      if (!sealed) return
      hold(event)
      if (type !== 'paste') tell({ kind: 'copy-refused' })
    },
    true,
  )
const OPENS_ON_SCREEN =
  'select:not([multiple],[size]:not([size="1"])),input:is([type=color],[type=date],[type=time],[type=datetime-local],[type=month],[type=week])'
const opener = (event: Event) =>
  (event.composedPath()[0] as Partial<Element> | undefined)?.closest?.(OPENS_ON_SCREEN) ?? null
addEventListener(
  'mousedown',
  event => {
    const control = opener(event)
    if (control === null) return
    if (!sealed && !person.asksFor(control)) return
    event.preventDefault()
    ;(control as HTMLElement).focus()
  },
  true,
)
addEventListener(
  'click',
  event => {
    if (opener(event) !== null) event.preventDefault()
  },
  true,
)
addEventListener(
  'focusin',
  event => {
    const field = event.composedPath()[0] as Partial<Element> | undefined
    field?.removeAttribute?.('list')
  },
  true,
)

document.addEventListener(HELD_EVENT, event => {
  const said = (event as CustomEvent<unknown>).detail
  if (said === 'copy-refused') tell({ kind: said })
  else if (typeof said === 'string') tell({ kind: 'permission-refused', permission: said })
})

// Any answer from the network, and a script that writes one, can change a cookie: the host is told to look.
const ACTIVE_MS = 200
let telling = false
const active = () => {
  if (telling) return
  telling = true
  setTimeout(() => {
    telling = false
    tell({ kind: 'active' })
  }, ACTIVE_MS)
}
new PerformanceObserver(active).observe({ type: 'resource', buffered: true })
document.addEventListener(COOKIE_EVENT, active)

const now = () =>
  /* wall-clock: operation-timing -- How long a page has been quiet. */ performance.now()
let busy = 0
let last = now()
document.addEventListener(BUSY_EVENT, event => {
  busy = Math.max(0, busy + ((event as CustomEvent<unknown>).detail === true ? 1 : -1))
  last = now()
})
new MutationObserver(() => {
  last = now()
}).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })

const USED =
  /^(?:button|checkbox|combobox|link|listbox|menuitem|option|radio|searchbox|slider|spinbutton|switch|tab|textbox)$/u
const LARGE = 200
const large = (element: Element): boolean => {
  const { width, height } = element.getBoundingClientRect()
  return element.checkVisibility() && width >= LARGE && height >= LARGE
}
const shows = (node: number): boolean => {
  const box = elementOf(node)?.getBoundingClientRect()
  return box !== undefined && !(box.width === 1 && box.height === 1)
}
let drawn = false
/** Nothing to read, use or look into yet. A page without scripts has drawn all it will; empty boxes, a picture
 * and words in a box of one pixel, for a screen reader alone, are what a site has while its scripts start. */
function blank(): boolean {
  drawn ||=
    document.scripts.length === 0 ||
    treeOf(document).some(
      ({ node, role }) => (role === 'StaticText' || USED.test(role)) && shows(node),
    ) ||
    [...document.querySelectorAll('canvas,iframe,video')].some(large)
  return !drawn
}

const page: PageScript = {
  ...acts,
  ...read,
  calm: () => ({
    blank: blank(),
    loading: document.readyState === 'loading',
    busy: busy > 0,
    quietMs: now() - last,
  }),
  document: () => name,
  tree: () => treeOf(document),
  alive: node => nodeOf(node) !== undefined,
  origin: node => elementOf(node)?.ownerDocument.location.origin ?? null,
}
globals.__omne = { ...page, fill, storage, seal, answered: person.answered }
