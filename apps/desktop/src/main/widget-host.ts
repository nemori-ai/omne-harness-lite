import type { Edge } from './widget-dock.ts'
import { bindingsOf, deskKeys, type Shortcuts } from './widget-keys.ts'
import { EMPTY_TRAY, trayReport, type TrayState } from './widget-tray.ts'
import {
  deskMotion,
  type Asked,
  type Place,
  type Screens,
  type Timer,
  type WidgetWindow,
} from './widget-motion.ts'

export type { WidgetWindow }

export const DESK_ROUTE = '/device/desk'
export const DESK_TOKEN_HEADER = 'x-omne-desk'

/** Where one widget was on this device, and whether a person closed it. */
export type Kept = Place & Readonly<{ closed?: boolean }>
/** What this device keeps of the widgets of one owner (one tenant), by widget name. */
export type Saved = Readonly<Record<string, Readonly<Record<string, Kept>>>>

export type DeskHostDeps = Readonly<{
  token: string
  screens: Screens
  timer: Timer
  shortcuts: Shortcuts
  reducedMotion(): boolean
  warn(fields: Record<string, unknown>, text: string): void
  /** The menu bar item shows this now. */
  tray(state: TrayState): void
  read(): Saved
  write(saved: Saved): void
}>

export type DeskHost = Readonly<{
  route(request: Request): Promise<Response> | undefined
  /** Whether the next blank window the host page opens is one it asked for; it is taken by that window. */
  admit(key: string): Asked | undefined
  /** Whether the host page may open this window: only a blank one it asked for. */
  mayOpen(url: string, frameName: string): boolean
  created(key: string, window: WidgetWindow): void
  displaysChanged(): void
  /** A person picked this widget in the menu: the host page decides whether it opens or closes. */
  toggle(key: string): void
  hostGone(): void
}>

const isEdge = (value: unknown): value is Edge => value === 'left' || value === 'right'

function askedOf(body: unknown): Asked | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { key, title, width, height, edge } = body as Record<string, unknown>
  if (typeof key !== 'string' || key === '' || typeof title !== 'string') return undefined
  if (typeof width !== 'number' || typeof height !== 'number' || !isEdge(edge)) return undefined
  return { key, title, width, height, edge }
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
  const motion = deskMotion(
    deps.screens,
    deps.timer,
    (key, place) => keep(key, place),
    () => !deps.reducedMotion(),
  )
  const keys = deskKeys(deps.shortcuts, deps.warn, line => lease?.(line))
  let reported: Omit<TrayState, 'refused'> = EMPTY_TRAY
  const showTray = (): void => deps.tray({ ...reported, refused: keys.refused() })
  const closeAll = (): void => {
    motion.clear()
    keys.clear()
    reported = EMPTY_TRAY
    showTray()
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
      if (windows.has(one.key)) motion.update(one.key, one)
      return json(200)
    }
    if (path === 'close') {
      const { key, by } = (body ?? {}) as { key?: unknown; by?: unknown }
      if (typeof key !== 'string') return json(400)
      const window = windows.get(key)
      const place = motion.remove(key)
      if (place !== undefined) keep(key, place)
      if (window !== undefined && !window.gone()) window.close()
      windows.delete(key)
      asked.delete(key)
      if (by === 'person') keep(key, { closed: true })
      return json(200)
    }
    if (path === 'keys') {
      const bindings = bindingsOf(body)
      if (bindings === undefined || owner === undefined) return json(400)
      keys.set(bindings)
      showTray()
      return json(200)
    }
    if (path === 'tray') {
      const report = trayReport(body)
      if (report === undefined || owner === undefined) return json(400)
      reported = report
      showTray()
      return json(200)
    }
    if (path === 'summon') {
      motion.summonOrRelease()
      return json(200)
    }
    if (path === 'grip') {
      const { key, phase } = (body ?? {}) as { key?: unknown; phase?: unknown }
      if (typeof key !== 'string' || (phase !== 'grip' && phase !== 'drop')) return json(400)
      if (phase === 'grip') motion.grip(key)
      else motion.drop(key)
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
      motion.heard()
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
      motion.add(key, one, keptOf()[key], window)
    },
    displaysChanged() {
      motion.displaysChanged()
    },
    toggle(key) {
      lease?.({ kind: 'toggle', key })
    },
    hostGone() {
      lease = undefined
      closeAll()
    },
  }
}
