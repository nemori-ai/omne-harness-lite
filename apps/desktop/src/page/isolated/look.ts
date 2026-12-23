import type { IsolatedLook } from '../../shared/isolated-page.ts'
import { tokensOf } from '../shell/changes-sheet.ts'

function rulesOf(sheet: CSSStyleSheet | CSSGroupingRule): readonly CSSRule[] {
  try {
    return Array.from(sheet.cssRules)
  } catch {
    return []
  }
}

const facesIn = (rules: readonly CSSRule[]): readonly CSSFontFaceRule[] =>
  rules.flatMap(rule =>
    rule instanceof CSSFontFaceRule
      ? [rule]
      : 'cssRules' in rule
        ? facesIn(rulesOf(rule as CSSGroupingRule))
        : [],
  )

const facesOf = (page: Document): string =>
  Array.from(page.styleSheets)
    .flatMap(sheet =>
      facesIn(rulesOf(sheet)).map(face =>
        face.cssText.replace(/url\("([^"]+)"\)/g, (_all, file: string) => {
          const { pathname } = new URL(file, sheet.href ?? page.baseURI)
          return `url("${pathname}")`
        }),
      ),
    )
    .join('')

const DARK = '(prefers-color-scheme: dark)'

function schemeOf(page: Document): IsolatedLook['scheme'] {
  const named = getComputedStyle(page.documentElement).colorScheme
  if (named === 'dark' || named === 'light') return named
  return page.defaultView?.matchMedia(DARK).matches === true ? 'dark' : 'light'
}

function lookOf(page: Document, faces: string): IsolatedLook {
  const tokens = tokensOf(page)().flatMap(({ name, now }) => (now === null ? [] : `${name}:${now}`))
  const scheme = schemeOf(page)
  return {
    css: `${faces}:root{color-scheme:${scheme};${tokens.join(';')}}`,
    scheme,
    lang: page.documentElement.lang,
  }
}

export type AppLook = Readonly<{
  now(): IsolatedLook
  subscribe(changed: () => void): () => void
}>

/** What the application looks like now, worked out once for all isolated pages and again after a change of its look. */
export function appLook(page: Document, inked: (changed: () => void) => () => void): AppLook {
  const watching = new Set<() => void>()
  let faces: string | undefined
  let kept: IsolatedLook | undefined
  let stop: (() => void) | undefined
  const stale = (): void => {
    if (kept === undefined) return
    kept = undefined
    queueMicrotask(() => {
      if (kept === undefined) for (const changed of watching) changed()
    })
  }
  const watch = (): (() => void) => {
    const root = new MutationObserver(stale)
    root.observe(page.documentElement, { attributes: true })
    const dark = page.defaultView?.matchMedia(DARK)
    dark?.addEventListener('change', stale)
    const uninked = inked(stale)
    return () => {
      root.disconnect()
      dark?.removeEventListener('change', stale)
      uninked()
      kept = undefined
    }
  }
  return {
    now() {
      faces ??= facesOf(page)
      return (kept ??= lookOf(page, faces))
    },
    subscribe(changed) {
      watching.add(changed)
      stop ??= watch()
      return () => {
        watching.delete(changed)
        if (watching.size > 0) return
        stop?.()
        stop = undefined
      }
    },
  }
}
