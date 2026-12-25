import {
  isolatedAddress,
  type FromIsolated,
  type IsolatedControl,
  type IsolatedHeld,
  type IsolatedLook,
  type IsolatedStep,
  type ToIsolated,
} from '../../shared/isolated-page.ts'
import type { AppLook } from './look.ts'

export type IsolatedContent = Readonly<{
  html: string
  whole: boolean
  css: string
  modules: readonly string[]
}>

export type IsolatedHeard = Readonly<{
  message(value: unknown, from: Readonly<{ byPerson: boolean }>): void
  fault(text: string): void
}>

export type IsolatedFrame = Readonly<{
  show(content: IsolatedContent): void
  close(): void
}>

/** What an isolated page said it holds, its controls placed in the application's window. */
export type IsolatedSaid = Readonly<{
  text: string
  controls: readonly Readonly<{
    name: string
    role: string
    value: string
    box: Readonly<{ x: number; y: number; w: number; h: number }>
  }>[]
  more: number
  did?: 'done' | 'missing'
}>

/** An isolated page as the application asks it; undefined is one that did not answer. */
export type IsolatedReading = Readonly<{
  read(signal: AbortSignal): Promise<IsolatedSaid | undefined>
  step(step: IsolatedStep, signal: AbortSignal): Promise<IsolatedSaid | undefined>
  faults(): readonly string[]
}>

const pages = new WeakMap<Element, IsolatedReading>()

export const isolatedAt = (frame: Element): IsolatedReading | undefined => pages.get(frame)

/** How long the application waits for an isolated page: to say what it shows, and to do one step. */
export type IsolatedWaits = Readonly<{ readMs: number; stepMs: number }>
export const ISOLATED_WAITS: IsolatedWaits = { readMs: 3_000, stepMs: 5_000 }
const FAULTS = 5
const CONTROLS = 60

const words = (value: unknown, most: number): string =>
  typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, most) : ''
const whole = (value: unknown): number =>
  Number.isFinite(value) ? Math.max(0, Math.round(value as number)) : 0

/** What came back is what untrusted code said: only text and numbers, each held to a size, pass. */
function heldOf(
  said: Partial<IsolatedHeld>,
  at: Readonly<{ left: number; top: number }>,
): IsolatedSaid {
  const listed: readonly unknown[] = Array.isArray(said.controls) ? said.controls : []
  return {
    text: words(said.text, 600),
    more: whole(said.more),
    controls: listed.slice(0, CONTROLS).flatMap(each => {
      const { name, role, value, x, y, w, h } = (each ?? {}) as Partial<IsolatedControl>
      const called = words(name, 90)
      if (called === '') return []
      return [
        {
          name: called,
          role: words(role, 40) || 'control',
          value: words(value, 120),
          box: {
            x: whole(at.left + Number(x)),
            y: whole(at.top + Number(y)),
            w: whole(w),
            h: whole(h),
          },
        },
      ]
    }),
  }
}

const LEAST = 24

const OUTSIDE = /^(?:https?|mailto):/i

const same = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((code, at) => code === other[at])

/** Drives one frame: what it was given only grows, so only what is new is sent; a page loaded again is given all of it. */
export function driveIsolated(
  frame: HTMLIFrameElement,
  options: Readonly<{
    most: number
    look: AppLook
    heard: IsolatedHeard
    id?: string
    waits?: IsolatedWaits
  }>,
): IsolatedFrame {
  const page = frame.ownerDocument.defaultView!
  const { most, look, heard, id = crypto.randomUUID(), waits = ISOLATED_WAITS } = options
  let wanted: IsolatedContent | undefined
  let ready = false
  let worn: Readonly<{ look: IsolatedLook; css: string }> | undefined
  let ran: readonly string[] | undefined
  let written: string | undefined
  let over = false
  let faults: readonly string[] = []
  let asks = 0
  const waiting = new Map<number, (said: IsolatedSaid | undefined) => void>()
  const unsent: Extract<ToIsolated, { ask: number }>[] = []

  const tell = (message: ToIsolated): void => frame.contentWindow?.postMessage(message, '*')

  const dress = (css: string): void => {
    const now = look.now()
    if (worn?.look === now && worn.css === css) return
    worn = { look: now, css }
    frame.style.colorScheme = now.scheme
    tell({ t: 'look', ...now, css: now.css + css })
  }

  const dropAsked = (): void => {
    unsent.length = 0
    for (const answer of waiting.values()) answer(undefined)
  }

  const ask = (
    asked: Readonly<{ t: 'read' }> | Readonly<{ t: 'step'; step: IsolatedStep }>,
    within: number,
    signal: AbortSignal,
  ): Promise<IsolatedSaid | undefined> =>
    new Promise(resolve => {
      asks += 1
      const mine = asks
      const done = (said: IsolatedSaid | undefined): void => {
        waiting.delete(mine)
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        resolve(said)
      }
      const stop = (): void => done(undefined)
      const timer = setTimeout(stop, within)
      signal.addEventListener('abort', stop, { once: true })
      waiting.set(mine, done)
      const message = { ...asked, ask: mine }
      if (ready && written !== undefined) tell(message)
      else unsent.push(message)
    })

  const load = (): void => {
    ready = false
    faults = []
    dropAsked()
    frame.style.opacity = '0'
    frame.src = isolatedAddress(page.location, id)
  }

  const settle = (): void => {
    if (!ready || wanted === undefined) return
    const { html, whole, css, modules } = wanted
    if (ran !== undefined && !same(ran, modules)) return load()
    dress(css)
    if (ran === undefined) for (const code of modules) tell({ t: 'module', code })
    ran = modules
    // Once its scripts have run a page takes no more text, so anything new starts it over.
    if (written === undefined || (over && html !== written) || !html.startsWith(written)) {
      tell({ t: 'begin', most })
      written = ''
      over = false
      faults = []
    }
    if (html.length > written.length) tell({ t: 'write', text: html.slice(written.length) })
    written = html
    if (whole && !over) {
      over = true
      tell({ t: 'run' })
    }
    for (const message of unsent.splice(0)) if (waiting.has(message.ask)) tell(message)
  }

  const told = (message: FromIsolated): void => {
    if (message.t === 'ready') {
      ready = true
      worn = ran = written = undefined
      settle()
    } else if (message.t === 'size' && Number.isFinite(message.height)) {
      frame.style.height = `${String(Math.min(Math.max(LEAST, message.height), most))}px`
      frame.style.opacity = '1'
    } else if (message.t === 'fault') {
      faults = [...faults, words(String(message.text), 240) || 'an error with no text'].slice(
        -FAULTS,
      )
      heard.fault(String(message.text))
    } else if (message.t === 'held')
      waiting.get(message.ask)?.({
        ...heldOf(message, frame.getBoundingClientRect()),
        ...(message.did === undefined ? {} : { did: message.did === 'done' ? 'done' : 'missing' }),
      })
    else if (message.t === 'send') heard.message(message.value, { byPerson: message.byPerson })
    else if (message.t === 'open' && message.byPerson && OUTSIDE.test(String(message.url)))
      page.open(String(message.url), '_blank', 'noopener,noreferrer')
  }

  const listen = (event: MessageEvent<FromIsolated>): void => {
    if (event.source !== null && event.source === frame.contentWindow) told(event.data)
  }

  page.addEventListener('message', listen)
  const unlook = look.subscribe(settle)
  frame.style.height = `${String(LEAST)}px`
  load()
  pages.set(frame, {
    faults: () => faults,
    read: signal => ask({ t: 'read' }, waits.readMs, signal),
    step: (step, signal) => ask({ t: 'step', step }, waits.stepMs, signal),
  })
  return {
    show(content) {
      wanted = content
      settle()
    },
    close() {
      page.removeEventListener('message', listen)
      unlook()
      pages.delete(frame)
      dropAsked()
    },
  }
}
