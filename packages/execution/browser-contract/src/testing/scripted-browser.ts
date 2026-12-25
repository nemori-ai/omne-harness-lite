import {
  barredHold,
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
  type ActReport,
  type BrowserFacility,
  type BrowserStep,
  type BrowserTarget,
  type FillValue,
  type OutlineItem,
  type PageChallenge,
  type ReadNode,
  type PageEvent,
  type SignInFacts,
  type StepOutcome,
  type TabHold,
} from '../index.ts'
import { handoverOf, stepHandover, type HandoverEvent } from '@omne-harness/handover'
import type { FacilityReason, FacilityResult } from '@omne-harness/execution-environment-contract'
import { scriptedPng } from './png.ts'
import { BROWSER_TEST_SITE, type SiteElement, type SitePage } from './browser-site.ts'

export const SCRIPTED_SITE_ORIGIN = 'http://site.test'
const NOT_FOUND_PAGE: SitePage = {
  title: 'Not found',
  elements: [{ kind: 'heading', text: 'Not found' }],
}
const CHUNK = 4000

type Tab = {
  readonly id: string
  hold: TabHold
  history: string[]
  at: number
  doc: number
  values: Map<number, string>
  secrets: Set<number>
  autofilled: string | undefined
  revealed: boolean
  covered: boolean
  shot: Shot | null
}
type Located = Readonly<{ index: number; element: SiteElement | 'accept' }>
type Shot = Readonly<{ width: number; height: number }>
/** A place on the page with nothing the outline names. */
const SPOT = 'spot'

/** The secrets the scripted facility can type: a reference, its value, and the one origin it may be typed into. */
export type ScriptedSecrets = Readonly<
  Record<string, Readonly<{ text: string; destination: string; remembered?: true }>>
>

export type ScriptedBrowserFacility = Readonly<{
  facility: BrowserFacility<unknown>
  /** The browser process ends: every tab it had answers `closed` from now on. */
  crash(): void
}>

const pageOf = (tab: Tab): SitePage =>
  BROWSER_TEST_SITE[tab.history[tab.at] ?? ''] ?? NOT_FOUND_PAGE
const urlOf = (tab: Tab) => `${SCRIPTED_SITE_ORIGIN}${tab.history[tab.at] ?? ''}`

function roleOf(element: SiteElement): string | undefined {
  switch (element.kind) {
    case 'heading':
      return 'heading'
    case 'textbox':
    case 'password':
      return 'textbox'
    case 'select':
      return 'combobox'
    case 'button':
      return 'button'
    case 'link':
      return 'link'
    case 'text':
    case 'canvas':
    case 'challenge':
      return undefined
  }
}
const ACTIONABLE = new Set(['textbox', 'combobox', 'button', 'link'])
const hasCanvas = (tab: Tab) => pageOf(tab).elements.some(element => element.kind === 'canvas')
function challengeOf(tab: Tab): PageChallenge | null {
  const mark = pageOf(tab).elements.find(element => element.kind === 'challenge')
  return mark?.kind === 'challenge' ? mark.vendor : null
}
/** The page as the real backends lay it out for a hit: shown elements one under another in equal rows. */
function hit(tab: Tab, fy: number): Located | typeof SPOT {
  if (tab.covered || hasCanvas(tab)) return SPOT
  const rows = pageOf(tab).elements.flatMap((element, index) =>
    element.kind === 'challenge' || (element.kind === 'text' && element.later && !tab.revealed)
      ? []
      : [{ element, index }],
  )
  const row = rows[Math.min(rows.length - 1, Math.floor(fy * rows.length))]
  const role = row === undefined ? undefined : roleOf(row.element)
  return row === undefined || role === undefined || !ACTIONABLE.has(role) ? SPOT : row
}
const nameOf = (element: SiteElement) =>
  'name' in element ? element.name : 'text' in element ? element.text : ''

function outlineOf(tab: Tab): OutlineItem[] {
  const page = pageOf(tab)
  const items: OutlineItem[] = []
  page.elements.forEach((element, index) => {
    const role = roleOf(element)
    if (role === undefined) return
    const states = element.kind === 'button' && element.disabled ? ['disabled'] : []
    items.push({
      ref: `${tab.id}|${String(tab.doc)}|${String(index)}`,
      role,
      name: nameOf(element),
      states,
    })
  })
  if (page.cover !== undefined && tab.covered)
    items.push({
      ref: `${tab.id}|${String(tab.doc)}|${String(page.elements.length)}`,
      role: 'button',
      name: page.cover.accept,
      states: [],
    })
  return items
}

function textOf(tab: Tab): string {
  const page = pageOf(tab)
  const lines = page.elements.flatMap(element =>
    element.kind === 'challenge' || (element.kind === 'text' && element.later && !tab.revealed)
      ? []
      : [nameOf(element)],
  )
  if (page.cover !== undefined && tab.covered) lines.push(page.cover.accept)
  return lines.join('\n')
}

function structureNodesOf(tab: Tab, only: number | null): ReadNode[] {
  const page = pageOf(tab)
  const node = (element: SiteElement, index: number): ReadNode => {
    const value = tab.values.get(index)
    return {
      ref: null,
      role: roleOf(element) ?? 'text',
      name: nameOf(element),
      value:
        value === undefined || value === ''
          ? null
          : element.kind === 'password' || tab.secrets.has(index)
            ? PASSWORD_MASK
            : value,
      states: element.kind === 'button' && element.disabled ? ['disabled'] : [],
      depth: 0,
    }
  }
  return page.elements.flatMap((element, index) =>
    (only !== null && only !== index) || (element.kind === 'text' && element.later && !tab.revealed)
      ? []
      : [node(element, index)],
  )
}
function renderNode(node: ReadNode): string {
  const value = node.value === null ? '' : ` value="${node.value}"`
  const states = node.states.length === 0 ? '' : ` [${node.states.join(', ')}]`
  return `${node.role} "${node.name}"${value}${states}`
}
function structureOf(tab: Tab, only: number | null): string {
  return structureNodesOf(tab, only).map(renderNode).join('\n')
}

const keyOf = (item: OutlineItem) => `${item.role}|${item.name}`

const rejected = (requestId: string, reason: FacilityReason): FacilityResult<never> => ({
  kind: 'rejected',
  requestId,
  reason,
})
const done = <T>(requestId: string, value: T): FacilityResult<T> => ({
  kind: 'done',
  requestId,
  value,
})

function fresh(tab: Tab): void {
  tab.doc += 1
  tab.values = new Map()
  tab.secrets = new Set()
  tab.revealed = false
  tab.covered = pageOf(tab).cover !== undefined
  tab.shot = null
}

function newTab(id: string, path: string): Tab {
  const tab: Tab = {
    id,
    hold: { holder: 'agent', locked: false },
    history: [path],
    at: 0,
    doc: 0,
    values: new Map(),
    secrets: new Set(),
    autofilled: undefined,
    revealed: false,
    covered: false,
    shot: null,
  }
  fresh(tab)
  return tab
}

function go(tab: Tab, path: string): void {
  tab.history = [...tab.history.slice(0, tab.at + 1), path]
  tab.at = tab.history.length - 1
  fresh(tab)
}

function pathOf(url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  return parsed.origin === SCRIPTED_SITE_ORIGIN ? parsed.pathname : '/elsewhere'
}

const brief = (tab: Tab, events: readonly PageEvent[] = []) => ({
  tab: tab.id,
  url: urlOf(tab),
  title: pageOf(tab).title,
  outline: outlineOf(tab),
  more: 0,
  events,
  challenge: challengeOf(tab),
})

function locate(tab: Tab, ref: string): Located | undefined {
  const [id, doc, index] = ref.split('|')
  if (id !== tab.id || doc !== String(tab.doc) || index === undefined || !/^\d+$/.test(index))
    return undefined
  const page = pageOf(tab)
  const at = Number(index)
  if (at === page.elements.length && page.cover !== undefined && tab.covered)
    return { index: at, element: 'accept' }
  const element = page.elements[at]
  return element === undefined ? undefined : { index: at, element }
}

const refusal = (
  reason: Extract<StepOutcome, { kind: 'refused' }>['reason'],
  candidates: readonly OutlineItem[] = [],
): StepOutcome => ({ kind: 'refused', reason, candidates })

function target(
  tab: Tab,
  on: BrowserTarget,
  shot: Shot | null,
): Located | StepOutcome | typeof SPOT {
  if (on.by === 'point') {
    if (shot === null) return refusal('no-shot')
    if (!(on.x >= 0 && on.y >= 0 && on.x < shot.width && on.y < shot.height))
      return refusal('off-shot')
    return hit(tab, on.y / shot.height)
  }
  if (on.by === 'ref') return locate(tab, on.ref) ?? refusal('stale')
  const matches = outlineOf(tab).filter(item => item.role === on.role && item.name === on.name)
  if (matches.length === 0) return refusal('not-found')
  if (matches.length > 1) return refusal('ambiguous', matches)
  return locate(tab, (matches[0] as OutlineItem).ref) as Located
}

function waitFor(tab: Tab, text: string): StepOutcome {
  if (pageOf(tab).elements.some(e => e.kind === 'text' && e.later && e.text.includes(text)))
    tab.revealed = true
  return textOf(tab).includes(text) ? { kind: 'done' } : refusal('not-appeared')
}

function typed(
  tab: Tab,
  element: SiteElement,
  value: FillValue,
  secrets: ScriptedSecrets,
): string | 'wrong-destination' | 'no-secret' {
  if (value.kind === 'text') return value.text
  const secret = secrets[value.reference]
  if (secret === undefined) return 'no-secret'
  const frame = 'frame' in element && element.frame !== undefined ? element.frame : siteOf(tab)
  return secret.destination === frame ? secret.text : 'wrong-destination'
}

function step(
  tab: Tab,
  each: BrowserStep,
  events: PageEvent[],
  secrets: ScriptedSecrets,
  shot: Shot | null,
): StepOutcome {
  if (each.do === 'press') return { kind: 'done' }
  if (each.do === 'wait') return waitFor(tab, each.text)
  if (each.do === 'scroll') {
    if (each.on === undefined) return { kind: 'done' }
    const found = target(tab, each.on, shot)
    return found === SPOT ? { kind: 'done' } : 'kind' in found ? found : { kind: 'done' }
  }
  const found = target(tab, each.on, shot)
  if (found === SPOT)
    return each.do === 'click' || each.do === 'hover' ? { kind: 'done' } : refusal('unsuitable')
  if ('kind' in found) return found
  if (each.do === 'hover') return { kind: 'done' }
  const { element, index } = found
  if (element === 'accept') {
    if (each.do !== 'click') return refusal('unsuitable')
    tab.covered = false
    return { kind: 'done' }
  }
  if (element.kind === 'button' && element.disabled) return refusal('disabled')
  if (element.kind === 'button' && element.covered && tab.covered)
    return refusal(
      'obscured',
      outlineOf(tab).filter(item => item.name === pageOf(tab).cover?.accept),
    )
  if (each.do === 'fill') {
    if (element.kind !== 'textbox' && element.kind !== 'password') return refusal('unsuitable')
    const text = typed(tab, element, each.value, secrets)
    if (text === 'wrong-destination' || text === 'no-secret') return refusal(text)
    tab.values.set(index, text)
    if (each.value.kind === 'secret') tab.secrets.add(index)
    if (each.value.kind === 'secret' && secrets[each.value.reference]?.remembered)
      tab.autofilled = siteOf(tab)
    return { kind: 'done' }
  }
  if (each.do === 'select') {
    if (element.kind !== 'select') return refusal('unsuitable')
    if (!element.options.includes(each.option)) return refusal('not-found')
    tab.values.set(index, each.option)
    return { kind: 'done' }
  }
  if (element.kind === 'link') go(tab, element.href)
  if (element.kind === 'button' && element.action !== undefined) {
    if ('go' in element.action) go(tab, element.action.go)
    else
      events.push({ kind: 'window-refused', url: `${SCRIPTED_SITE_ORIGIN}${element.action.popup}` })
  }
  return { kind: 'done' }
}

const MOVED: StepOutcome = { kind: 'refused', reason: 'moved', candidates: [] }
const siteOf = (tab: Tab) => new URL(urlOf(tab)).origin

function actOn(
  tab: Tab,
  steps: readonly BrowserStep[],
  expect: string | undefined,
  secrets: ScriptedSecrets,
): ActReport {
  const before = outlineOf(tab)
  const doc = tab.doc
  let shot = tab.shot
  tab.shot = null
  const events: PageEvent[] = []
  const outcomes: StepOutcome[] = []
  const held = expect ?? siteOf(tab)
  for (const each of steps) {
    const outcome = siteOf(tab) === held ? step(tab, each, events, secrets, shot) : MOVED
    shot = null
    outcomes.push(outcome)
    if (outcome.kind !== 'done') break
  }
  if (signInFieldsOf(tab).length === 0) tab.autofilled = undefined
  const after = outlineOf(tab)
  const had = new Set(before.map(keyOf))
  const has = new Set(after.map(keyOf))
  const appeared = after.filter(item => !had.has(keyOf(item)))
  const gone = before.filter(item => !has.has(keyOf(item))).length
  const everyDone = outcomes.length === steps.length && outcomes.every(o => o.kind === 'done')
  return {
    tab: tab.id,
    url: urlOf(tab),
    title: pageOf(tab).title,
    outcomes,
    appeared,
    gone,
    events,
    challenge: challengeOf(tab),
    canvas: hasCanvas(tab),
    unchanged: everyDone && tab.doc === doc && appeared.length === 0 && gone === 0,
  }
}

function signInFieldsOf(tab: Tab): Extract<SignInFacts, { kind: 'form' }>['fields'] {
  const fields: { name: 'username' | 'password'; ref: string }[] = []
  pageOf(tab).elements.forEach((element, index) => {
    if (element.kind !== 'textbox' && element.kind !== 'password') return
    const name = signInFieldOf({ password: element.kind === 'password', name: element.name })
    if (name !== undefined && !fields.some(field => field.name === name))
      fields.push({ name, ref: `${tab.id}|${String(tab.doc)}|${String(index)}` })
  })
  return fields
}

function signInOf(tab: Tab): SignInFacts {
  const fields = signInFieldsOf(tab)
  if (fields.length === 0) return { kind: 'none', tab: tab.id, url: urlOf(tab) }
  const origin = siteOf(tab)
  const submit = pageOf(tab).elements.findIndex(
    element => element.kind === 'button' && isSignInSubmit(element.name),
  )
  return {
    kind: 'form',
    tab: tab.id,
    origin,
    fields,
    submit: submit < 0 ? null : `${tab.id}|${String(tab.doc)}|${String(submit)}`,
    rememberedFailed: tab.autofilled === origin,
  }
}

function contentOf(tab: Tab, what: 'text' | 'structure', scoped: Located | null): string {
  const only = scoped === null ? null : scoped.index
  if (what === 'structure') return structureOf(tab, only)
  if (scoped === null) return textOf(tab)
  return scoped.element === 'accept' ? (pageOf(tab).cover?.accept ?? '') : nameOf(scoped.element)
}

function readOf(
  tab: Tab,
  what: 'text' | 'structure',
  scoped: Located | null,
  start: number,
  limit: number | undefined,
): { content: string; cursor: string | null; nodes?: readonly ReadNode[] } {
  const nodes =
    what === 'structure' ? structureNodesOf(tab, scoped === null ? null : scoped.index) : null
  const whole = nodes === null ? contentOf(tab, what, scoped) : nodes.map(renderNode).join('\n')
  const end = start + Math.min(limit ?? CHUNK, CHUNK * 2)
  const content = whole.slice(start, end)
  const cursor = end < whole.length ? String(end) : null
  if (nodes === null) return { content, cursor }
  const picked = nodes.filter((node, index) => {
    const offset = nodes.slice(0, index).reduce((sum, each) => sum + renderNode(each).length + 1, 0)
    return offset < end && offset + renderNode(node).length > start
  })
  return { content, cursor, nodes: picked }
}

/** A browser facility over the test site; it never starts a browser. */
export function createScriptedBrowserFacility(
  secrets: ScriptedSecrets = {},
): ScriptedBrowserFacility {
  let generation = 1
  let opened = 0
  const tabs = new Map<string, Tab>()
  const tabOf = (id: string): Tab | FacilityReason => {
    const tab = tabs.get(id)
    if (tab !== undefined) return tab
    const [made] = id.split('.')
    return made !== undefined &&
      made !== String(generation) &&
      /^\d+$/.test(made) &&
      Number(made) < generation
      ? 'closed'
      : 'notFound'
  }
  /** Whether the turn came about, by the same rules as a real browser has. */
  const turned = (tab: Tab, event: HandoverEvent): boolean => {
    const { state, effects } = stepHandover(handoverOf(tab.hold), event)
    tab.hold = state.hold
    return !effects.some(({ do: what }) => what === 'refuse')
  }
  const agentTab = (id: string): Tab | FacilityReason => {
    const tab = tabOf(id)
    return typeof tab !== 'string' && barredHold(tab.hold) ? 'conflict' : tab
  }

  const facility: BrowserFacility<unknown> = {
    async open({ requestId, tab: id, destination }) {
      const path = 'url' in destination ? pathOf(destination.url) : undefined
      if ('url' in destination && path === undefined) return rejected(requestId, 'invalidInput')
      if (id === null) {
        if (path === undefined) return rejected(requestId, 'invalidInput')
        opened += 1
        const tab = newTab(`${String(generation)}.${String(opened)}`, path)
        tabs.set(tab.id, tab)
        return done(requestId, brief(tab))
      }
      const tab = agentTab(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      if (path !== undefined) go(tab, path)
      else if ('go' in destination) {
        const to =
          destination.go === 'back'
            ? tab.at - 1
            : destination.go === 'forward'
              ? tab.at + 1
              : tab.at
        if (to < 0 || to >= tab.history.length) return rejected(requestId, 'invalidInput')
        tab.at = to
        fresh(tab)
      }
      return done(requestId, brief(tab))
    },
    async find({ requestId, tab: id, query, role }) {
      if (query.trim() === '') return rejected(requestId, 'invalidInput')
      const tab = agentTab(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      const wanted = query.toLowerCase()
      const items = outlineOf(tab).filter(
        item => item.name.toLowerCase().includes(wanted) && (role === null || item.role === role),
      )
      return done(requestId, { tab: tab.id, items, more: 0 })
    },
    async read({ requestId, tab: id, what, scope, cursor, limit }) {
      const tab = agentTab(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      const start = cursor === null ? 0 : /^\d+$/.test(cursor) ? Number(cursor) : Number.NaN
      if (Number.isNaN(start)) return rejected(requestId, 'invalidInput')
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
        return rejected(requestId, 'invalidInput')
      const scoped = scope === null ? null : locate(tab, scope)
      if (scoped === undefined) return rejected(requestId, 'notFound')
      return done(requestId, { tab: tab.id, what, ...readOf(tab, what, scoped, start, limit) })
    },
    async act({ requestId, tab: id, steps, expect }) {
      if (steps.length === 0) return rejected(requestId, 'invalidInput')
      const tab = agentTab(id)
      return typeof tab === 'string'
        ? rejected(requestId, tab)
        : done(requestId, actOn(tab, steps, expect, secrets))
    },
    async shot({ requestId, tab: id, scope, longSide }) {
      const tab = agentTab(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      if (!Number.isSafeInteger(longSide) || longSide < 1)
        return rejected(requestId, 'invalidInput')
      if (scope !== null && locate(tab, scope) === undefined) return rejected(requestId, 'notFound')
      const [wide, high] = scope === null ? [320, 200] : [80, 24]
      const scale = Math.min(1, longSide / Math.max(wide, high))
      const width = Math.max(1, Math.round(wide * scale))
      const height = Math.max(1, Math.round(high * scale))
      tab.shot = scope === null ? { width, height } : null
      return done(requestId, {
        tab: tab.id,
        image: {
          width,
          height,
          mediaType: 'image/png' as const,
          bytes: scriptedPng(width, height),
        },
        takenAt: '2026-01-01T00:00:00.000Z',
      })
    },
    async tabs({ requestId, close }) {
      if (close !== null) {
        const tab = agentTab(close)
        if (typeof tab === 'string') return rejected(requestId, tab)
        tabs.delete(tab.id)
      }
      return done(
        requestId,
        [...tabs.values()].map(tab => ({
          tab: tab.id,
          url: urlOf(tab),
          title: pageOf(tab).title,
          hold: tab.hold,
        })),
      )
    },
    async give({ requestId, tab: id, token }) {
      const tab = tabOf(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      return turned(tab, { kind: 'ask', token, returnAfterMs: null, now: 0 })
        ? done(requestId, brief(tab))
        : rejected(requestId, 'conflict')
    },
    async takeBack({ requestId, tab: id, token, answered }) {
      const tab = tabOf(id)
      if (typeof tab === 'string') return rejected(requestId, tab)
      if (tab.hold.holder === 'agent') return done(requestId, brief(tab))
      const woke = turned(tab, { kind: 'wake', token, answered, now: 0 })
      if (!woke || barredHold(tab.hold)) return rejected(requestId, 'conflict')
      tab.shot = null
      return done(requestId, brief(tab, [{ kind: 'person-used' }]))
    },
    async signInFacts({ requestId, tab: id }) {
      const tab = agentTab(id)
      return typeof tab === 'string' ? rejected(requestId, tab) : done(requestId, signInOf(tab))
    },
  }
  return {
    facility,
    crash() {
      tabs.clear()
      generation += 1
    },
  }
}
