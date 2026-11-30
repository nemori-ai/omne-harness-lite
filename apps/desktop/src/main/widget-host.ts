export const DESK_ROUTE = '/device/desk'
export const DESK_TOKEN_HEADER = 'x-omne-desk'

export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type Edge = 'left' | 'right'

/** A widget window as the host of the desk needs it; the Electron window is behind it. */
export type WidgetWindow = Readonly<{
  bounds(): Rect
  place(bounds: Rect): void
  show(): void
  close(): void
  gone(): boolean
}>

/** Where one widget was on this device, and whether a person closed it. */
export type Kept = Readonly<{ x?: number; y?: number; edge?: Edge | null; closed?: boolean }>
/** What this device keeps of the widgets of one owner (one tenant), by widget name. */
export type Saved = Readonly<Record<string, Readonly<Record<string, Kept>>>>

export type DeskHostDeps = Readonly<{
  token: string
  /** The work area of the screen a new widget goes on. */
  workArea(): Rect
  read(): Saved
  write(saved: Saved): void
}>

type Asked = Readonly<{ key: string; title: string; width: number; height: number; edge: Edge }>

export type DeskHost = Readonly<{
  route(request: Request): Promise<Response> | undefined
  /** Whether the next blank window the host page opens is one it asked for; it is taken by that window. */
  admit(key: string): Asked | undefined
  /** Whether the host page may open this window: only a blank one it asked for. */
  mayOpen(url: string, frameName: string): boolean
  created(key: string, window: WidgetWindow): void
  /** The host page went away: every widget window closes; what is kept stays. */
  hostGone(): void
}>

const MARGIN = 12

const isEdge = (value: unknown): value is Edge => value === 'left' || value === 'right'

function askedOf(body: unknown): Asked | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { key, title, width, height, edge } = body as Record<string, unknown>
  if (typeof key !== 'string' || key === '' || typeof title !== 'string') return undefined
  if (typeof width !== 'number' || typeof height !== 'number' || !isEdge(edge)) return undefined
  return { key, title, width, height, edge }
}

/** Where a widget goes: where this device kept it, held to the screen; otherwise flush to its edge. */
export function placeOf(asked: Asked, kept: Kept | undefined, area: Rect): Rect {
  const edge = kept === undefined ? asked.edge : kept.edge
  const width = Math.min(asked.width, area.width)
  const height = Math.min(asked.height, area.height)
  const fit = (value: number, low: number, span: number) =>
    Math.min(Math.max(value, low), low + span)
  const y = fit(kept?.y ?? area.y + MARGIN, area.y, area.height - height)
  if (edge === 'left') return { x: area.x, y, width, height }
  if (edge === 'right' || kept?.x === undefined)
    return { x: area.x + area.width - width, y, width, height }
  return { x: fit(kept.x, area.x, area.width - width), y, width, height }
}

const json = (status: number, body?: object): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

export function deskHost(deps: DeskHostDeps): DeskHost {
  let owner: string | undefined
  let lease: ((line: object) => void) | undefined
  const asked = new Map<string, Asked>()
  const windows = new Map<string, WidgetWindow>()
  const keptOf = (): Readonly<Record<string, Kept>> =>
    owner === undefined ? {} : (deps.read()[owner] ?? {})
  const keep = (key: string, change: Kept): void => {
    if (owner === undefined) return
    const saved = deps.read()
    deps.write({
      ...saved,
      [owner]: { ...saved[owner], [key]: { ...saved[owner]?.[key], ...change } },
    })
  }
  const closeAll = (): void => {
    for (const window of windows.values()) if (!window.gone()) window.close()
    windows.clear()
    asked.clear()
  }

  const openLease = (body: unknown): Response => {
    const said = (body as { owner?: unknown } | null)?.owner
    const next = typeof said === 'string' && said !== '' ? said : undefined
    if (next !== owner) closeAll()
    owner = next
    const closed = Object.entries(keptOf())
      .filter(([, kept]) => kept.closed === true)
      .map(([key]) => key)
    let write: ((line: object) => void) | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        write = line => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
          } catch {
            if (lease === write) lease = undefined
          }
        }
        write({ kind: 'started', closed })
      },
      cancel() {
        if (lease === write) lease = undefined
      },
    })
    lease = write
    return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } })
  }

  const handle = async (path: string, request: Request): Promise<Response> => {
    const body: unknown = await request.json().catch(() => undefined)
    if (path === 'lease') return openLease(body)
    if (path === 'open') {
      const one = askedOf(body)
      if (one === undefined || owner === undefined) return json(400)
      asked.set(one.key, one)
      keep(one.key, { closed: false })
      return json(200)
    }
    if (path === 'close') {
      const { key, by } = (body ?? {}) as { key?: unknown; by?: unknown }
      if (typeof key !== 'string') return json(400)
      const window = windows.get(key)
      if (window !== undefined && !window.gone()) {
        const { x, y } = window.bounds()
        keep(key, { x, y })
        window.close()
      }
      windows.delete(key)
      asked.delete(key)
      if (by === 'person') keep(key, { closed: true })
      return json(200)
    }
    return json(404)
  }

  return {
    route(request) {
      const { pathname } = new URL(request.url)
      if (pathname !== DESK_ROUTE && !pathname.startsWith(`${DESK_ROUTE}/`)) return undefined
      if (request.method !== 'POST' || request.headers.get(DESK_TOKEN_HEADER) !== deps.token)
        return Promise.resolve(json(404))
      return handle(pathname.slice(DESK_ROUTE.length + 1), request)
    },
    admit(key) {
      const one = asked.get(key)
      if (one === undefined || windows.has(key)) return undefined
      return one
    },
    mayOpen(url, frameName) {
      return url === 'about:blank' && this.admit(frameName) !== undefined
    },
    created(key, window) {
      const one = asked.get(key)
      if (one === undefined) return window.close()
      windows.set(key, window)
      window.place(placeOf(one, keptOf()[key], deps.workArea()))
      window.show()
    },
    hostGone() {
      lease = undefined
      closeAll()
    },
  }
}
