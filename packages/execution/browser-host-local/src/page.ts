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
    const value = node.value === undefined ? null : text(node.value)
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
        role: text(node.role),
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

const centre = (quad: readonly number[]) => {
  const mean = (axis: number) =>
    quad.filter((_, at) => at % 2 === axis).reduce((sum, each) => sum + each, 0) / 4
  return { x: mean(0), y: mean(1) }
}

/** Which kinds of element each pointer action can be done on. */
const SUITS: Readonly<Record<'click' | 'fill' | 'select', (kind: string) => boolean>> = {
  click: () => true,
  fill: kind => kind === 'editable',
  select: kind => kind === 'select',
}

/** A hit test checks immediately once scrolled in view; only waits when layout is still moving or occluded. */
async function reach(raw: CDPSession, node: NodeId): Promise<Reach> {
  let last: string | undefined
  for (let attempt = 0; attempt < STEADY_TRIES; attempt += 1) {
    try {
      await raw.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
      const { quads } = await raw.send('DOM.getContentQuads', { backendNodeId: node })
      const quad = quads[0]
      if (quad === undefined) return { obscured: null }
      const point = centre(quad)
      const hit = await raw.send('DOM.getNodeForLocation', {
        x: Math.round(point.x),
        y: Math.round(point.y),
        includeUserAgentShadowDOM: false,
      })
      if (await within(raw, node, hit.backendNodeId)) return point
      const now = JSON.stringify(quad)
      if (now !== last && attempt + 1 < STEADY_TRIES) {
        last = now
        await new Promise(resolve => setTimeout(resolve, STEADY_GAP_MS))
        continue
      }
      return { obscured: hit.backendNodeId }
    } catch {
      return { obscured: null }
    }
  }
  return { obscured: null }
}

async function within(raw: CDPSession, node: NodeId, hit: NodeId): Promise<boolean> {
  if (hit === node) return true
  const [outer, inner] = await Promise.all(
    [node, hit].map(
      async backendNodeId => (await raw.send('DOM.resolveNode', { backendNodeId })).object.objectId,
    ),
  )
  if (outer === undefined || inner === undefined) return false
  const { result } = await raw.send('Runtime.callFunctionOn', {
    objectId: outer,
    functionDeclaration: 'function (other) { return this.contains(other) }',
    arguments: [{ objectId: inner }],
    returnByValue: true,
  })
  return result.value === true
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

const KIND_OF = `function () {
  if (this.disabled === true || this.getAttribute('aria-disabled') === 'true') return 'disabled'
  if (this instanceof HTMLSelectElement) return 'select'
  if (this instanceof HTMLTextAreaElement || this.isContentEditable) return 'editable'
  if (this instanceof HTMLInputElement) return ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'hidden'].includes(this.type) ? 'other' : this.readOnly ? 'other' : 'editable'
  return 'other'
}`

const HIDE_TYPED = `function () { this.style.setProperty('-webkit-text-security', 'disc') }`
const SELECT_ALL = `function () {
  if (typeof this.select === 'function') this.select()
  else { const range = document.createRange(); range.selectNodeContents(this); const chosen = getSelection(); chosen.removeAllRanges(); chosen.addRange(range) }
}`

const CHOOSE = `function (option) {
  const found = Array.from(this.options).find(each => each.label === option || each.text === option || each.value === option)
  if (found === undefined) return false
  this.value = found.value
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}`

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
  readonly #hidden: (() => void)[] = []
  #events: PageEvent[] = []

  constructor(page: Page, raw: CDPSession, around: AroundAction, window: PageWindow) {
    this.#page = page
    this.#raw = raw
    this.#around = around
    this.#window = window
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

  async go(
    destination: { readonly url: string } | { readonly go: 'back' | 'forward' | 'reload' },
  ): Promise<'arrived' | 'failed' | 'unknown'> {
    const loadGraceMs = 350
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
      await Promise.race([
        this.#page.waitForFunction('document.readyState === "complete"', { timeout: loadGraceMs }),
        new Promise(resolve => setTimeout(resolve, loadGraceMs)),
      ]).catch(() => undefined)
      return 'arrived'
    } catch (failure) {
      return failure instanceof Error && failure.name === 'TimeoutError' ? 'unknown' : 'failed'
    }
  }

  async facts(): Promise<{ readonly url: string; readonly title: string }> {
    return { url: this.#page.url(), title: await this.#page.title() }
  }

  async tree(): Promise<readonly TreeNode[]> {
    const [{ nodes }, passwords] = await Promise.all([
      this.#raw.send('Accessibility.getFullAXTree'),
      passwordInputs(this.#raw),
    ])
    return treeOf(nodes as unknown as AxNode[], passwords)
  }

  async alive(node: NodeId): Promise<boolean> {
    return (
      (await onElement<boolean>(this.#raw, node, 'function () { return this.isConnected }')) ===
      true
    )
  }

  async frameOriginOf(node: NodeId): Promise<string | undefined> {
    return onElement<string>(
      this.#raw,
      node,
      'function () { return this.ownerDocument.location.origin }',
    )
  }

  perform(action: DriverAction): Promise<DriverOutcome> {
    return this.#around(() => this.#perform(action))
  }

  async #perform(action: DriverAction): Promise<DriverOutcome> {
    if (action.do === 'press') return this.#press(action.key)
    if (action.do === 'point') {
      const { clientWidth, clientHeight } = await this.#viewport()
      try {
        await this.#page.mouse.click(action.fx * clientWidth, action.fy * clientHeight)
        return { kind: 'done' }
      } catch {
        return { kind: 'unknown' }
      }
    }
    const kind = await onElement<string>(this.#raw, action.node, KIND_OF)
    if (kind === undefined) return { kind: 'obscured', by: null }
    if (kind === 'disabled') return { kind: 'disabled' }
    if (!SUITS[action.do](kind)) return { kind: 'unsuitable' }
    const point = await reach(this.#raw, action.node)
    if ('obscured' in point) return obscuredBy(this.#raw, point.obscured)
    try {
      return await this.#dispatch(action, point)
    } catch {
      return { kind: 'unknown' }
    }
  }

  async #dispatch(
    action: Exclude<DriverAction, { do: 'press' | 'point' }>,
    point: { readonly x: number; readonly y: number },
  ): Promise<DriverOutcome> {
    switch (action.do) {
      case 'click':
        await this.#page.mouse.click(point.x, point.y)
        await new Promise(resolve => setTimeout(resolve, 30))
        return { kind: 'done' }
      case 'fill':
        await this.#raw.send('DOM.focus', { backendNodeId: action.node })
        await onElement(this.#raw, action.node, SELECT_ALL)
        await this.#raw.send('Input.insertText', { text: action.text })
        await onElement(
          this.#raw,
          action.node,
          `function () { this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })) }`,
        )
        if (action.secret) await onElement(this.#raw, action.node, HIDE_TYPED)
        return { kind: 'done' }
      case 'select': {
        const chosen = await onElement<boolean>(
          this.#raw,
          action.node,
          `function () { return (${CHOOSE}).call(this, ${JSON.stringify(action.option)}) }`,
        )
        return chosen === undefined ? { kind: 'unknown' } : { kind: chosen ? 'done' : 'no-option' }
      }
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
      await this.#page.waitForFunction(
        `document.body !== null && document.body.innerText.includes(${JSON.stringify(wanted)})`,
        { timeout: withinMs, polling: APPEARS_POLL_MS },
      )
      return true
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'TimeoutError') return false
      throw failure
    }
  }

  async text(scope: NodeId | null): Promise<string> {
    if (scope === null) {
      const { result } = await this.#raw.send('Runtime.evaluate', {
        expression: 'document.body?.innerText ?? ""',
        returnByValue: true,
      })
      return typeof result.value === 'string' ? result.value : ''
    }
    return (
      (await onElement<string>(
        this.#raw,
        scope,
        'function () { return this.innerText ?? this.textContent ?? "" }',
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
