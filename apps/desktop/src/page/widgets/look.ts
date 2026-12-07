import { visualRecordKernel } from '../../shared/visual-record.ts'
import { TOKENS_KEY } from '../shell/boot-tokens.ts'
import { VISUAL_KEY } from '../shell/visual.ts'
import { dropBootTokens } from '../surface/boot-tokens.ts'
import { bootLocal, bootVisual } from '../theme-boot.ts'

type LookHost = Pick<
  Window,
  'localStorage' | 'matchMedia' | 'addEventListener' | 'removeEventListener'
>

/** The host page wears what the main window keeps: its theme, its size and the tokens the whole app is tinted
 with, painted again each time another window changes them or the system turns dark or light. */
export function followAppLook(host: LookHost, root: HTMLElement): () => void {
  const paint = (): void => {
    dropBootTokens(root)
    bootVisual(visualRecordKernel, host, root, VISUAL_KEY)
    bootLocal(host, root)
  }
  const stored = (event: StorageEvent): void => {
    if (event.key === null || event.key === VISUAL_KEY || event.key === TOKENS_KEY) paint()
  }
  const dark =
    typeof host.matchMedia === 'function'
      ? host.matchMedia('(prefers-color-scheme: dark)')
      : undefined
  host.addEventListener('storage', stored)
  dark?.addEventListener('change', paint)
  return () => {
    host.removeEventListener('storage', stored)
    dark?.removeEventListener('change', paint)
  }
}

/** A widget window's root is the host page's root: the same attributes, kept the same while either lives. */
export function mirrorRoot(from: Element, into: Element): () => void {
  const copy = (): void => {
    for (const name of into.getAttributeNames())
      if (!from.hasAttribute(name)) into.removeAttribute(name)
    for (const name of from.getAttributeNames()) {
      const value = from.getAttribute(name) ?? ''
      if (into.getAttribute(name) !== value) into.setAttribute(name, value)
    }
  }
  copy()
  const watcher = new MutationObserver(copy)
  watcher.observe(from, { attributes: true })
  return () => watcher.disconnect()
}
