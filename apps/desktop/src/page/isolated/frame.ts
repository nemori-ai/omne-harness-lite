import {
  isolatedAddress,
  type FromIsolated,
  type IsolatedLook,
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

const LEAST = 24

const OUTSIDE = /^(?:https?|mailto):/i

const same = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((code, at) => code === other[at])

/** Drives one frame: what it was given only grows, so only what is new is sent; a page loaded again is given all of it. */
export function driveIsolated(
  frame: HTMLIFrameElement,
  options: Readonly<{ most: number; look: AppLook; heard: IsolatedHeard; id?: string }>,
): IsolatedFrame {
  const page = frame.ownerDocument.defaultView!
  const { most, look, heard, id = crypto.randomUUID() } = options
  let wanted: IsolatedContent | undefined
  let ready = false
  let worn: Readonly<{ look: IsolatedLook; css: string }> | undefined
  let ran: readonly string[] | undefined
  let written: string | undefined
  let over = false

  const tell = (message: ToIsolated): void => frame.contentWindow?.postMessage(message, '*')

  const dress = (css: string): void => {
    const now = look.now()
    if (worn?.look === now && worn.css === css) return
    worn = { look: now, css }
    frame.style.colorScheme = now.scheme
    tell({ t: 'look', ...now, css: now.css + css })
  }

  const load = (): void => {
    ready = false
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
    }
    if (html.length > written.length) tell({ t: 'write', text: html.slice(written.length) })
    written = html
    if (whole && !over) {
      over = true
      tell({ t: 'run' })
    }
  }

  const told = (message: FromIsolated): void => {
    if (message.t === 'ready') {
      ready = true
      worn = ran = written = undefined
      settle()
    } else if (message.t === 'size' && Number.isFinite(message.height)) {
      frame.style.height = `${String(Math.min(Math.max(LEAST, message.height), most))}px`
      frame.style.opacity = '1'
    } else if (message.t === 'fault') heard.fault(String(message.text))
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
  return {
    show(content) {
      wanted = content
      settle()
    },
    close() {
      page.removeEventListener('message', listen)
      unlook()
    },
  }
}
