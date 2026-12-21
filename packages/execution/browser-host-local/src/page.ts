import type {
  DocumentId,
  DriverAction,
  DriverOutcome,
  DriverPage,
  NodeId,
  Picture,
  Point,
  TreeNode,
} from '@omne-harness/browser'
import type { PageChallenge, PageEvent } from '@omne-harness/execution-environment-contract'
import type { CDPSession, KeyInput, Page } from 'puppeteer-core'
import { currentRawCdpAxTreeDecoder, utf8BytesOf } from './raw-cdp-bypass.ts'

export const NAVIGATION_MS = 30_000

/** Wraps every action of a page: the backend checks the seat around it. */
export type AroundAction = <T>(work: () => Promise<T>) => Promise<T>
const STEADY_TRIES = 3
const STEADY_GAP_MS = 50
const APPEARS_POLL_MS = 100

type AxValue = { readonly value?: unknown }
type AxNode = {
  readonly nodeId: string
  readonly ignored?: boolean
  readonly role?: AxValue
  readonly name?: AxValue
  readonly value?: AxValue
  readonly properties?: readonly { readonly name: string; readonly value: AxValue }[]
  readonly parentId?: string
  readonly backendDOMNodeId?: number
}

const STATES = ['disabled', 'checked', 'expanded', 'selected', 'required', 'readonly', 'focused']
const MASKED = /^•+$/u

const text = (value: AxValue | undefined): string =>
  typeof value?.value === 'string'
    ? value.value
    : value?.value === undefined
      ? ''
      : String(value.value)

/** The tree of the main frame, one node per element the browser exposes, parents by element. */
export function treeOf(
  nodes: readonly AxNode[],
  passwords: ReadonlySet<NodeId> = new Set(),
): TreeNode[] {
  const byId = new Map(nodes.map(node => [node.nodeId, node]))
  const element = (id: string | undefined): NodeId | null => {
    for (
      let at = id === undefined ? undefined : byId.get(id);
      at !== undefined;
      at = at.parentId === undefined ? undefined : byId.get(at.parentId)
    )
      if (!at.ignored && at.backendDOMNodeId !== undefined) return at.backendDOMNodeId
    return null
  }
  return nodes.flatMap(node => {
    if (node.ignored || node.backendDOMNodeId === undefined) return []
    const role = text(node.role)
    const linkUrl =
      node.value === undefined && role === 'link'
        ? text(node.properties?.find(each => each.name === 'url')?.value)
        : ''
    const value =
      node.value !== undefined
        ? text(node.value)
        : linkUrl !== '' && !/^(?:javascript|data):/iu.test(linkUrl)
          ? linkUrl
          : null
    const states = STATES.filter(name =>
      node.properties?.some(
        each =>
          each.name === name &&
          (each.value.value === true ||
            each.value.value === 'true' ||
            each.value.value === 'mixed'),
      ),
    )
    return [
      {
        node: node.backendDOMNodeId,
        role,
        name: text(node.name),
        states,
        value,
        secret: passwords.has(node.backendDOMNodeId) || (value !== null && MASKED.test(value)),
        parent: element(node.parentId),
      },
    ]
  })
}

// An empty password input shows no dots in the tree, so the inputs are found by their type, one call each.
async function passwordInputs(raw: CDPSession): Promise<ReadonlySet<NodeId>> {
  try {
    const { result } = await raw.send('Runtime.evaluate', {
      expression: "[...document.querySelectorAll('input[type=password]')]",
    })
    if (result.objectId === undefined) return new Set()
    const { result: items } = await raw.send('Runtime.getProperties', {
      objectId: result.objectId,
      ownProperties: true,
    })
    const ids = await Promise.all(
      items.flatMap(item =>
        /^\d+$/u.test(item.name) && item.value?.objectId !== undefined
          ? [raw.send('DOM.describeNode', { objectId: item.value.objectId })]
          : [],
      ),
    )
    await raw.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => undefined)
    return new Set(ids.map(({ node }) => node.backendNodeId))
  } catch {
    return new Set()
  }
}

async function interactiveElements(raw: CDPSession): Promise<ReadonlySet<NodeId>> {
  try {
    const { result } = await raw.send('Runtime.evaluate', {
      expression: `(() => {
        const out = []
        const seen = new Set()
        const push = el => { if (el && !seen.has(el) && out.length < 48) { seen.add(el); out.push(el) } }
        for (const el of document.querySelectorAll('[role="gridcell"],[onclick],[tabindex="0"],[aria-haspopup]')) {
          if (out.length >= 48) break
          const r = el.getBoundingClientRect()
          if (r.width > 0 && r.height > 0 && (el.innerText || el.getAttribute('aria-label') || '').trim().length <= 80) push(el)
        }
        let scanned = 0
        for (const el of document.querySelectorAll('div,span,td,li')) {
          if (out.length >= 48 || scanned >= 400) break
          if (el.children.length > 4) continue
          const txt = (el.innerText || el.getAttribute('aria-label') || '').trim()
          if (!txt || txt.length > 60) continue
          scanned += 1
          const r = el.getBoundingClientRect()
          if (r.width <= 0 || r.height <= 0) continue
          if (getComputedStyle(el).cursor === 'pointer') push(el)
        }
        return out
      })()`,
    })
    if (result.objectId === undefined) return new Set()
    const { result: items } = await raw.send('Runtime.getProperties', {
      objectId: result.objectId,
      ownProperties: true,
    })
    const ids = await Promise.all(
      items.flatMap(item =>
        /^\d+$/u.test(item.name) && item.value?.objectId !== undefined
          ? [raw.send('DOM.describeNode', { objectId: item.value.objectId })]
          : [],
      ),
    )
    await raw.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => undefined)
    return new Set(ids.map(({ node }) => node.backendNodeId))
  } catch {
    return new Set()
  }
}

function promoteInteractiveNodes(
  tree: readonly TreeNode[],
  interactive: ReadonlySet<NodeId>,
): TreeNode[] {
  if (interactive.size === 0) return [...tree]
  const NON_SEMANTIC = new Set(['generic', 'gridcell', 'cell', 'StaticText', 'group'])
  const textByParent = new Map<NodeId, string[]>()
  for (const n of tree) {
    if (n.parent !== null && n.name.trim().length > 0) {
      const list = textByParent.get(n.parent) ?? []
      if (list.length < 3) list.push(n.name.trim())
      textByParent.set(n.parent, list)
    }
  }
  return tree.map(n => {
    if (!interactive.has(n.node) || !NON_SEMANTIC.has(n.role)) return n
    const label = n.name.trim() || (textByParent.get(n.node) ?? []).join(' ').trim()
    return label.length > 0 ? { ...n, role: 'button', name: label } : n
  })
}

async function onElement<T>(raw: CDPSession, node: NodeId, body: string): Promise<T | undefined> {
  try {
    const { object } = await raw.send('DOM.resolveNode', { backendNodeId: node })
    if (object.objectId === undefined) return undefined
    const { result } = await raw.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: body,
      returnByValue: true,
    })
    await raw.send('Runtime.releaseObject', { objectId: object.objectId })
    return result.value as T
  } catch {
    return undefined
  }
}

export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

type Reach = { readonly x: number; readonly y: number } | { readonly obscured: NodeId | null }

/** Which kinds of element each pointer action can be done on. */
const SUITS: Readonly<Record<'click' | 'hover' | 'fill' | 'select', (kind: string) => boolean>> = {
  click: () => true,
  hover: () => true,
  fill: kind => kind === 'editable',
  select: kind => kind === 'select' || kind === 'combobox',
}

type ProbeResult = {
  readonly kind: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly clear: boolean
  readonly pageX: number
  readonly pageY: number
}

const PROBE_AND_REACH = `function probe() {
  if (this.nodeType === 3 && this.parentElement) return probe.call(this.parentElement)
  let kind = 'other'
  const tag = (this.tagName || '').toUpperCase()
  const role = (this.getAttribute && (this.getAttribute('role') || '')).toLowerCase()
  const hasPopup = this.getAttribute && this.getAttribute('aria-haspopup')
  if (this.disabled === true || this.getAttribute('aria-disabled') === 'true') kind = 'disabled'
  else if (tag === 'SELECT') kind = 'select'
  else if (tag === 'TEXTAREA' || this.isContentEditable) kind = 'editable'
  else if (tag === 'INPUT') {
    kind = ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'hidden'].includes(this.type)
      ? 'other'
      : this.readOnly ? 'other' : 'editable'
  } else if (role === 'combobox' || role === 'listbox' || hasPopup === 'listbox' || hasPopup === 'menu') {
    kind = 'combobox'
  }
  const measure = () => {
    const r = this.getBoundingClientRect()
    const doc = this.ownerDocument || document
    const win = doc.defaultView || window
    const localX = r.left + r.width / 2
    const localY = r.top + r.height / 2
    const effW = r.width
    const effH = r.height
    const anchor = this
    const top = doc.elementFromPoint(localX, localY)
    let clear = top !== null && (top === anchor || anchor.contains(top) || (top.contains(anchor) && (() => { const tr = top.getBoundingClientRect(); return tr.width <= Math.max(effW * 8, 360) && tr.height <= Math.max(effH * 4, 120) })()))
    let fx = localX
    let fy = localY
    let cur = win
    while (cur && cur.frameElement) {
      const fr = cur.frameElement.getBoundingClientRect()
      fx += fr.left
      fy += fr.top
      const parentDoc = cur.frameElement.ownerDocument
      if (clear && parentDoc) {
        const pt = parentDoc.elementFromPoint(fx, fy)
        clear = pt !== null && (pt === cur.frameElement || cur.frameElement.contains(pt))
      }
      cur = cur.parent
    }
    const topWin = cur || window
    return { kind, x: fx, y: fy, width: effW, height: effH, clear, pageX: Math.round(fx + topWin.scrollX), pageY: Math.round(fy + topWin.scrollY), topHeight: topWin.innerHeight }
  }
  let m = measure()
  const win = (this.ownerDocument && this.ownerDocument.defaultView) || window
  const scrollEl = this.scrollIntoView ? this : this.parentElement
  if (m.width <= 0 || m.height <= 0 || !m.clear || m.y < 0 || m.y > m.topHeight) {
    let cur = win
    while (cur && cur.frameElement) {
      cur.frameElement.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      cur = cur.parent
    }
    if (scrollEl && scrollEl.scrollIntoView) scrollEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    m = measure()
  }
  return m
}`

/** Single-IPC kind check, scroll-into-view and hit-test; only waits when layout is still moving or occluded. */
async function probeElement(
  raw: CDPSession,
  node: NodeId,
): Promise<{ readonly kind: string; readonly reach: Reach } | undefined> {
  let last: string | undefined
  for (let attempt = 0; attempt < STEADY_TRIES; attempt += 1) {
    try {
      const m = await onElement<ProbeResult>(raw, node, PROBE_AND_REACH)
      if (m === undefined) return undefined
      if (m.width <= 0 || m.height <= 0) return { kind: m.kind, reach: { obscured: null } }
      if (m.clear) return { kind: m.kind, reach: { x: m.x, y: m.y } }
      const now = `${Math.round(m.x)},${Math.round(m.y)}`
      if (now !== last && attempt + 1 < STEADY_TRIES) {
        last = now
        await new Promise(resolve => setTimeout(resolve, STEADY_GAP_MS))
        continue
      }
      const hit = await raw
        .send('DOM.getNodeForLocation', {
          x: m.pageX,
          y: m.pageY,
          includeUserAgentShadowDOM: false,
        })
        .catch(() => ({ backendNodeId: null }))
      return { kind: m.kind, reach: { obscured: hit.backendNodeId } }
    } catch {
      return undefined
    }
  }
  return undefined
}

async function obscuredBy(raw: CDPSession, by: NodeId | null): Promise<DriverOutcome> {
  if (by === null) return { kind: 'obscured', by: null }
  try {
    const { nodes } = await raw.send('Accessibility.getPartialAXTree', {
      backendNodeId: by,
      fetchRelatives: false,
    })
    return { kind: 'obscured', by: treeOf(nodes as unknown as AxNode[])[0] ?? null }
  } catch {
    return { kind: 'obscured', by: null }
  }
}

const ACTIONABLE =
  'a[href],button,input,select,textarea,[contenteditable],[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem]'
const CANVAS_SHARE = `(() => {
  const view = innerWidth * innerHeight
  if (view === 0) return 0
  let covered = 0
  for (const canvas of document.querySelectorAll('canvas')) {
    const box = canvas.getBoundingClientRect()
    const wide = Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0))
    const high = Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0))
    covered += wide * high
  }
  return Math.min(1, covered / view)
})()`
const CHALLENGE = `(() => {
  if (document.querySelector('.cf-turnstile,[name="cf-turnstile-response"],script[src*="challenges.cloudflare.com"]')) return 'turnstile'
  if (document.querySelector('.g-recaptcha,[name="g-recaptcha-response"]')) return 'recaptcha'
  if (document.querySelector('.h-captcha,[name="h-captcha-response"]')) return 'hcaptcha'
  return null
})()`

const HIDE_TYPED = `function () { this.style.setProperty('-webkit-text-security', 'disc') }`
const SELECT_ALL = `function () {
  if (typeof this.select === 'function') this.select()
  else { const range = document.createRange(); range.selectNodeContents(this); const chosen = getSelection(); chosen.removeAllRanges(); chosen.addRange(range) }
}`

const REACT_SYNC_FILL = `function () {
  this.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText' }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  this.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Unidentified' }))
}`

const CHOOSE = `function (option) {
  const norm = s => String(s || '').trim().toLowerCase()
  const want = norm(option)
  const opts = Array.from(this.options)
  const found =
    opts.find(each => each.label === option || each.text === option || each.value === option) ||
    opts.find(each => norm(each.label) === want || norm(each.text) === want || norm(each.value) === want) ||
    opts.find(each => norm(each.text).includes(want) || norm(each.label).includes(want))
  if (found === undefined) return false
  this.value = found.value
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}`

const CHOOSE_POPUP_OPTION = `function (option) {
  const norm = s => String(s || '').trim().toLowerCase()
  const want = norm(option)
  const doc = (this && this.ownerDocument) || document
  const items = Array.from(doc.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"],li[data-value],button[role="option"]'))
    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
  const hit =
    items.find(el => norm(el.innerText || el.textContent) === want || norm(el.getAttribute('aria-label')) === want) ||
    items.find(el => norm(el.innerText || el.textContent).includes(want))
  if (!hit) return false
  hit.click()
  return true
}`

const SETTLE_PROBE = `(() => {
  if (!window.__omneSettle) {
    const state = { lastMut: performance.now(), nextId: 1, inflight: new Map() }
    const track = () => {
      const id = state.nextId++
      const now = performance.now()
      state.inflight.set(id, now)
      state.lastMut = now
      let finished = false
      return () => {
        if (finished) return
        finished = true
        state.inflight.delete(id)
        state.lastMut = performance.now()
      }
    }
    new MutationObserver(() => { state.lastMut = performance.now() })
      .observe(document.documentElement || document, { subtree: true, childList: true, attributes: true, characterData: true })
    try {
      if (typeof window.fetch === 'function') {
        const origFetch = window.fetch
        window.fetch = function (...args) {
          const done = track()
          try {
            return Promise.resolve(origFetch.apply(this, args)).finally(done)
          } catch (err) {
            done()
            throw err
          }
        }
      }
    } catch {}
    try {
      if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
        const origSend = XMLHttpRequest.prototype.send
        XMLHttpRequest.prototype.send = function (...args) {
          const done = track()
          this.addEventListener('loadend', done, { once: true })
          try {
            return origSend.apply(this, args)
          } catch (err) {
            done()
            throw err
          }
        }
      }
    } catch {}
    window.__omneSettle = state
  }
  const now = performance.now()
  let active = 0
  for (const [id, started] of window.__omneSettle.inflight) {
    if (now - started > 1500) window.__omneSettle.inflight.delete(id)
    else active += 1
  }
  return { ready: document.readyState, idle: now - window.__omneSettle.lastMut, active }
})()`

function collectChildFrameIds(tree: {
  readonly frame?: { readonly id?: string }
  readonly childFrames?: readonly unknown[]
}): string[] {
  const ids: string[] = []
  const visit = (node: {
    readonly frame?: { readonly id?: string }
    readonly childFrames?: readonly unknown[]
  }) => {
    for (const child of node.childFrames ?? []) {
      const c = child as {
        readonly frame?: { readonly id?: string }
        readonly childFrames?: readonly unknown[]
      }
      if (typeof c.frame?.id === 'string') ids.push(c.frame.id)
      visit(c)
    }
  }
  visit(tree)
  return ids
}

export type PageWindow = {
  readonly show: () => Promise<boolean>
  readonly hide: () => Promise<void>
  readonly close: () => Promise<void>
}

export class PuppeteerPage implements DriverPage {
  readonly #page: Page
  readonly #raw: CDPSession
  readonly #around: AroundAction
  readonly #window: PageWindow
  readonly #readRawAxTree: (() => Promise<string | undefined>) | undefined
  readonly #hidden: (() => void)[] = []
  #events: PageEvent[] = []

  constructor(
    page: Page,
    raw: CDPSession,
    around: AroundAction,
    window: PageWindow,
    readRawAxTree?: () => Promise<string | undefined>,
  ) {
    this.#page = page
    this.#raw = raw
    this.#around = around
    this.#window = window
    this.#readRawAxTree = readRawAxTree
  }

  heard(happened: PageEvent): void {
    this.#events.push(happened)
  }

  hiddenByPerson(): void {
    for (const listener of this.#hidden) listener()
  }

  async document(): Promise<DocumentId> {
    const { frameTree } = await this.#raw.send('Page.getFrameTree')
    return frameTree.frame.loaderId
  }

  async #settle(capMs: number, quietMs: number): Promise<void> {
    const start =
      /* wall-clock: operation-timing -- Bound adaptive DOM quiet settle wait. */ Date.now()
    let limit = capMs
    while (
      /* wall-clock: operation-timing -- Bound adaptive DOM quiet settle wait. */ Date.now() -
        start <
      limit
    ) {
      const probe = await this.#evaluate<{
        readonly ready: string
        readonly idle: number
        readonly active?: number
      }>(SETTLE_PROBE).catch(() => undefined)
      if (probe === undefined) {
        await new Promise(resolve => setTimeout(resolve, 40))
        continue
      }
      if (probe.ready === 'loading') limit = Math.max(capMs, 1500)
      else if ((probe.active ?? 0) === 0 && probe.idle >= quietMs) return
      const wait = Math.min(80, Math.max(20, quietMs - Math.floor(probe.idle)))
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }

  async go(
    destination: { readonly url: string } | { readonly go: 'back' | 'forward' | 'reload' },
  ): Promise<'arrived' | 'failed' | 'unknown'> {
    const options = { waitUntil: 'domcontentloaded' as const, timeout: NAVIGATION_MS }
    try {
      if ('url' in destination) await this.#page.goto(destination.url, options)
      else if (destination.go === 'reload') await this.#page.reload(options)
      else {
        const moved =
          destination.go === 'back'
            ? await this.#page.goBack(options)
            : await this.#page.goForward(options)
        if (moved === null) return 'failed'
      }
      await this.#settle(650, 70)
      return 'arrived'
    } catch (failure) {
      return failure instanceof Error && failure.name === 'TimeoutError' ? 'unknown' : 'failed'
    }
  }

  async facts(): Promise<{ readonly url: string; readonly title: string }> {
    return { url: this.#page.url(), title: await this.#page.title() }
  }

  async outlineDirect(refPrefix: string, budget: number) {
    const decoder = currentRawCdpAxTreeDecoder()
    if (decoder?.outlineDirect === undefined || this.#readRawAxTree === undefined) return null
    const rawFrame = await this.#readRawAxTree()
    if (rawFrame === undefined || rawFrame.includes('"error":')) return null
    return decoder.outlineDirect(utf8BytesOf(rawFrame), refPrefix, budget)
  }

  async tree(): Promise<readonly TreeNode[]> {
    const decoder = currentRawCdpAxTreeDecoder()
    let mainTree: TreeNode[] | null = null
    let passwords: ReadonlySet<NodeId> | null = null
    let interactive: ReadonlySet<NodeId> | null = null
    let frameTreeRes: { readonly frameTree: Parameters<typeof collectChildFrameIds>[0] } | null =
      null
    if (decoder !== null && this.#readRawAxTree !== undefined) {
      const [rawFrame, pw, ft, ia] = await Promise.all([
        this.#readRawAxTree(),
        passwordInputs(this.#raw),
        this.#raw.send('Page.getFrameTree').catch(() => null),
        interactiveElements(this.#raw),
      ])
      passwords = pw
      frameTreeRes = ft
      interactive = ia
      if (rawFrame !== undefined && !rawFrame.includes('"error":')) {
        const decoded = decoder.decodeTree(utf8BytesOf(rawFrame), pw)
        if (decoded !== null) mainTree = promoteInteractiveNodes(decoded, ia)
      }
    }
    if (mainTree === null) {
      const [{ nodes }, pw, ft, ia] = await Promise.all([
        this.#raw.send('Accessibility.getFullAXTree'),
        passwords === null ? passwordInputs(this.#raw) : Promise.resolve(passwords),
        frameTreeRes === null
          ? this.#raw.send('Page.getFrameTree').catch(() => null)
          : Promise.resolve(frameTreeRes),
        interactive === null ? interactiveElements(this.#raw) : Promise.resolve(interactive),
      ])
      passwords = pw
      frameTreeRes = ft
      interactive = ia
      mainTree = promoteInteractiveNodes(treeOf(nodes as unknown as AxNode[], pw), ia)
    }
    const childIds = frameTreeRes === null ? [] : collectChildFrameIds(frameTreeRes.frameTree)
    if (childIds.length === 0) return mainTree
    const childTrees = await Promise.all(
      childIds.slice(0, 6).map(frameId =>
        this.#raw
          .send('Accessibility.getFullAXTree', { frameId })
          .then(res => treeOf(res.nodes as unknown as AxNode[], passwords ?? new Set()))
          .catch(() => [] as TreeNode[]),
      ),
    )
    const seen = new Set(mainTree.map(n => n.node))
    const merged: TreeNode[] = [...mainTree]
    for (const sub of childTrees) {
      for (const n of sub) {
        if (!seen.has(n.node)) {
          seen.add(n.node)
          merged.push(n)
        }
      }
    }
    return merged
  }

  async alive(node: NodeId): Promise<boolean> {
    return (
      (await onElement<boolean>(
        this.#raw,
        node,
        'function () { return this.isConnected || Boolean(this.parentElement && this.parentElement.isConnected) }',
      )) === true
    )
  }

  async frameOriginOf(node: NodeId): Promise<string | undefined> {
    return onElement<string>(
      this.#raw,
      node,
      'function () { const d = this.ownerDocument || (this.parentElement && this.parentElement.ownerDocument); return d && d.location ? d.location.origin : undefined }',
    )
  }

  perform(action: DriverAction): Promise<DriverOutcome> {
    return this.#around(() => this.#perform(action))
  }

  async #perform(action: DriverAction): Promise<DriverOutcome> {
    if (action.do === 'press') return this.#press(action.key)
    if (action.do === 'scroll') return this.#scroll(action.direction, action.node)
    if (action.do === 'point' || action.do === 'hover-point') {
      const { clientWidth, clientHeight } = await this.#viewport()
      try {
        if (action.do === 'hover-point') {
          await this.#page.mouse.move(action.fx * clientWidth, action.fy * clientHeight)
          await new Promise(resolve => setTimeout(resolve, 60))
        } else {
          await this.#page.mouse.click(action.fx * clientWidth, action.fy * clientHeight)
        }
        return { kind: 'done' }
      } catch {
        return { kind: 'unknown' }
      }
    }
    const probed = await probeElement(this.#raw, action.node)
    if (probed === undefined) return { kind: 'obscured', by: null }
    if (probed.kind === 'disabled' && action.do !== 'hover') return { kind: 'disabled' }
    if (!SUITS[action.do](probed.kind)) return { kind: 'unsuitable' }
    if ('obscured' in probed.reach) return obscuredBy(this.#raw, probed.reach.obscured)
    try {
      return await this.#dispatch(action, probed.reach)
    } catch {
      return { kind: 'unknown' }
    }
  }

  async #dispatch(
    action: Exclude<DriverAction, { do: 'press' | 'point' | 'hover-point' | 'scroll' }>,
    point: { readonly x: number; readonly y: number },
  ): Promise<DriverOutcome> {
    switch (action.do) {
      case 'click':
        await this.#page.mouse.click(point.x, point.y)
        await this.#settle(260, 45)
        return { kind: 'done' }
      case 'hover':
        await this.#page.mouse.move(point.x, point.y)
        await onElement(
          this.#raw,
          action.node,
          `function () {
            this.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }))
            this.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))
          }`,
        )
        await new Promise(resolve => setTimeout(resolve, 60))
        return { kind: 'done' }
      case 'fill':
        await this.#raw.send('DOM.focus', { backendNodeId: action.node })
        await onElement(this.#raw, action.node, SELECT_ALL)
        await this.#raw.send('Input.insertText', { text: action.text })
        await onElement(this.#raw, action.node, REACT_SYNC_FILL)
        if (action.secret) await onElement(this.#raw, action.node, HIDE_TYPED)
        return { kind: 'done' }
      case 'select': {
        const isNative = await onElement<boolean>(
          this.#raw,
          action.node,
          'function () { return (this.tagName || "").toUpperCase() === "SELECT" }',
        )
        if (isNative === true) {
          const chosen = await onElement<boolean>(
            this.#raw,
            action.node,
            `function () { return (${CHOOSE}).call(this, ${JSON.stringify(action.option)}) }`,
          )
          return chosen === undefined
            ? { kind: 'unknown' }
            : { kind: chosen ? 'done' : 'no-option' }
        }
        await this.#page.mouse.click(point.x, point.y)
        await new Promise(resolve => setTimeout(resolve, 120))
        const picked = await onElement<boolean>(
          this.#raw,
          action.node,
          `function () { return (${CHOOSE_POPUP_OPTION}).call(this, ${JSON.stringify(action.option)}) }`,
        )
        return picked === true ? { kind: 'done' } : { kind: 'no-option' }
      }
    }
  }

  async #scroll(
    direction?: 'up' | 'down' | 'top' | 'bottom',
    node?: NodeId,
  ): Promise<DriverOutcome> {
    try {
      if (node !== undefined && direction === undefined) {
        await this.#raw.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
        await new Promise(resolve => setTimeout(resolve, 80))
        return { kind: 'done' }
      }
      const dir = direction ?? 'down'
      const expr =
        dir === 'top'
          ? 'window.scrollTo({ top: 0, behavior: "instant" })'
          : dir === 'bottom'
            ? 'window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })'
            : dir === 'up'
              ? 'window.scrollBy({ top: -Math.round(window.innerHeight * 0.85), behavior: "instant" })'
              : 'window.scrollBy({ top: Math.round(window.innerHeight * 0.85), behavior: "instant" })'
      if (node !== undefined) {
        await onElement(
          this.#raw,
          node,
          `function () {
            const h = Math.max(240, Math.round((this.clientHeight || window.innerHeight) * 0.85))
            if (${JSON.stringify(dir)} === 'top') this.scrollTop = 0
            else if (${JSON.stringify(dir)} === 'bottom') this.scrollTop = this.scrollHeight
            else if (${JSON.stringify(dir)} === 'up') this.scrollTop -= h
            else this.scrollTop += h
          }`,
        )
      } else {
        await this.#raw.send('Runtime.evaluate', { expression: expr })
      }
      await new Promise(resolve => setTimeout(resolve, 100))
      return { kind: 'done' }
    } catch {
      return { kind: 'unknown' }
    }
  }

  async #press(key: string): Promise<DriverOutcome> {
    const parts = key.split('+')
    const main = parts.pop() as KeyInput
    const held = parts as KeyInput[]
    try {
      for (const each of held) await this.#page.keyboard.down(each)
      await this.#page.keyboard.press(main)
      for (const each of held.toReversed()) await this.#page.keyboard.up(each)
      return { kind: 'done' }
    } catch (failure) {
      return failure instanceof Error && /Unknown key/u.test(failure.message)
        ? { kind: 'unsuitable' }
        : { kind: 'unknown' }
    }
  }

  async appears(wanted: string, withinMs: number): Promise<boolean> {
    try {
      const check = `(() => { const w = ${JSON.stringify(wanted)}; const walk = (d, n) => { if (!d || !d.body || n > 3) return false; if ((d.body.innerText || '').includes(w)) return true; for (const f of d.querySelectorAll('iframe')) { try { if (f.contentDocument && walk(f.contentDocument, n + 1)) return true } catch {} } return false }; return walk(document, 0) })()`
      await this.#page.waitForFunction(check, { timeout: withinMs, polling: APPEARS_POLL_MS })
      return true
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'TimeoutError') return false
      throw failure
    }
  }

  async text(scope: NodeId | null): Promise<string> {
    if (scope === null) {
      const { result } = await this.#raw.send('Runtime.evaluate', {
        expression: `(() => {
          const out = []
          const walk = (d, n) => {
            if (!d || !d.body || n > 3) return
            const t = d.body.innerText || ''
            const alts = []
            for (const img of d.querySelectorAll('img[alt]')) {
              const a = (img.getAttribute('alt') || '').trim()
              if (a && a.length <= 160 && !/^(logo|icon|avatar|image|photo|banner|decorative)$/i.test(a) && !t.includes(a)) {
                const r = img.getBoundingClientRect()
                if (r.width > 0 && r.height > 0 && alts.length < 24) alts.push('[img: ' + a + ']')
              }
            }
            const chunk = alts.length > 0 ? (t + '\\n' + alts.join('\\n')).trim() : t
            if (chunk.length > 0) out.push(chunk)
            for (const f of d.querySelectorAll('iframe')) {
              try { if (f.contentDocument) walk(f.contentDocument, n + 1) } catch {}
            }
          }
          walk(document, 0)
          return out.join('\\n\\n')
        })()`,
        returnByValue: true,
      })
      return typeof result.value === 'string' ? result.value : ''
    }
    return (
      (await onElement<string>(
        this.#raw,
        scope,
        `function () {
          const t = this.innerText ?? this.textContent ?? ""
          const alts = []
          if (typeof this.querySelectorAll === "function") {
            for (const img of this.querySelectorAll("img[alt]")) {
              const a = (img.getAttribute("alt") || "").trim()
              if (a && a.length <= 160 && !t.includes(a)) alts.push("[img: " + a + "]")
            }
          }
          return alts.length > 0 ? (t + "\\n" + alts.join("\\n")).trim() : t
        }`,
      )) ?? ''
    )
  }

  async picture(scope: NodeId | null, longSide: number): Promise<Picture> {
    const clip = scope === null ? await this.#visible() : await this.#box(scope)
    const ratio = await this.#evaluate<number>('window.devicePixelRatio')
    const scale = Math.min(1, longSide / (Math.max(clip.width, clip.height) * (ratio ?? 1)))
    const shot = await this.#raw.send('Page.captureScreenshot', {
      format: 'png',
      clip: { ...clip, scale },
    })
    const bytes = new Uint8Array(Buffer.from(shot.data, 'base64'))
    return { ...pngSize(bytes), bytes }
  }

  async hit({ fx, fy }: Point): Promise<NodeId | null> {
    const { clientWidth, clientHeight } = await this.#viewport()
    const { result } = await this.#raw.send('Runtime.evaluate', {
      expression: `document.elementFromPoint(${fx * clientWidth}, ${fy * clientHeight})?.closest(${JSON.stringify(ACTIONABLE)}) ?? null`,
    })
    if (result.objectId === undefined) return null
    const { node } = await this.#raw.send('DOM.describeNode', { objectId: result.objectId })
    return node.backendNodeId
  }

  async canvasShare(): Promise<number> {
    return (await this.#evaluate<number>(CANVAS_SHARE)) ?? 0
  }

  async challenge(): Promise<PageChallenge | null> {
    return (await this.#evaluate<PageChallenge | null>(CHALLENGE)) ?? null
  }

  async viewport() {
    const metrics = await this.#evaluate<{ y: number; height: number; totalHeight: number }>(
      '({ y: Math.round(window.scrollY || 0), height: Math.round(window.innerHeight || 0), totalHeight: Math.round(Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0)) })',
    )
    return metrics ?? null
  }

  async #evaluate<T>(expression: string): Promise<T | undefined> {
    const { result } = await this.#raw.send('Runtime.evaluate', { expression, returnByValue: true })
    return result.value as T | undefined
  }

  async #viewport() {
    const { cssLayoutViewport } = await this.#raw.send('Page.getLayoutMetrics')
    return cssLayoutViewport
  }

  async #visible() {
    const { pageX, pageY, clientWidth, clientHeight } = await this.#viewport()
    return { x: pageX, y: pageY, width: clientWidth, height: clientHeight }
  }

  async #box(node: NodeId) {
    await this.#raw.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
    const { model } = await this.#raw.send('DOM.getBoxModel', { backendNodeId: node })
    const [x1 = 0, y1 = 0, x2 = 0, , , y3 = 0] = model.border
    const { cssLayoutViewport } = await this.#raw.send('Page.getLayoutMetrics')
    return {
      x: x1 + cssLayoutViewport.pageX,
      y: y1 + cssLayoutViewport.pageY,
      width: Math.max(1, Math.round(x2 - x1)),
      height: Math.max(1, Math.round(y3 - y1)),
    }
  }

  drain(): readonly PageEvent[] {
    const events = this.#events
    this.#events = []
    return events
  }

  show(): Promise<boolean> {
    return this.#window.show()
  }

  hide(): Promise<void> {
    return this.#window.hide()
  }

  onHidden(listener: () => void): void {
    this.#hidden.push(listener)
  }

  close(): Promise<void> {
    return this.#window.close()
  }
}
