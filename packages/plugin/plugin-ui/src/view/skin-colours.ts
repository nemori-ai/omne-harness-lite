import {
  ACTION_TOKENS,
  APP_PART,
  RESERVED_TOKENS,
  apart,
  tooNear,
  type ActionToken,
  type Apart,
  type Painted,
  type Reserved,
} from '@omne-harness/shell-contract'
import type { SkinTokens } from '../looks.ts'

export type Scheme = 'light' | 'dark'

/** How the page paints a colour written as a value: under one scheme, inside the given tokens, outer layer first. */
export type Paint = (
  value: string,
  scheme: Scheme,
  layers: readonly SkinTokens[string][],
) => Painted | undefined

/** One colour of a skin that reads as a reserved one, as measured. */
export type Near = Readonly<{
  part: string
  token: ActionToken
  reserved: Reserved
  scheme: Scheme
  colour: Painted
  against: Painted
  apart: Apart
}>

const SCHEMES: readonly Scheme[] = ['light', 'dark']

const APP = APP_PART

/** The action colours a skin writes that read as amber (waiting) or red (failure), on each part it writes them on, light and dark. */
export function nearReserved(tokens: SkinTokens, paint: Paint): readonly Near[] {
  const app = tokens[APP] ?? {}
  const found: Near[] = []
  for (const [part, written] of Object.entries(tokens))
    for (const token of ACTION_TOKENS) {
      if (written[token] === undefined) continue
      const layers = part === APP ? [app] : [app, written]
      for (const scheme of SCHEMES) {
        const colour = paint(`var(${token})`, scheme, layers)
        if (colour === undefined) continue
        for (const reserved of Object.keys(RESERVED_TOKENS) as Reserved[]) {
          const against = paint(`var(${reserved})`, scheme, [app])
          if (against === undefined) continue
          const measured = apart(colour, against)
          if (tooNear(measured))
            found.push({ part, token, reserved, scheme, colour, against, apart: measured })
        }
      }
    }
  return found
}

const VAR = /var\((--[a-z0-9-]+)(?:,([^()]*))?\)/u

type Rules = Readonly<{ length: number; [index: number]: CSSRule }>

/** What the sheets of the page set at the root, as written: values that follow the scheme stay unresolved. */
function rootTexts(page: Document): ReadonlyMap<string, string> {
  const texts = new Map<string, string>()
  const read = (rules: Rules): void => {
    for (const rule of Array.from(rules)) {
      if (
        rule instanceof CSSStyleRule &&
        rule.selectorText.split(',').some(one => one.trim() === ':root')
      )
        for (const name of Array.from(rule.style))
          if (name.startsWith('--')) texts.set(name, rule.style.getPropertyValue(name).trim())
      if ('cssRules' in rule) read(rule.cssRules as Rules)
    }
  }
  for (const sheet of Array.from(page.styleSheets)) {
    try {
      read(sheet.cssRules)
    } catch {}
  }
  return texts
}

/** The sheets are built with light-dark() spelt as two names the page turns on and off by scheme. */
const SCHEME_NAME = 'lightningcss-'

const turnedBy = (name: string): Scheme | undefined => {
  const turned = name.slice(SCHEME_NAME.length + 2)
  return name.startsWith(`--${SCHEME_NAME}`) && (turned === 'light' || turned === 'dark')
    ? turned
    : undefined
}

function expanded(
  text: string,
  scheme: Scheme,
  layers: readonly SkinTokens[string][],
  root: ReadonlyMap<string, string>,
): string {
  let now = text
  for (let depth = 0; depth < 16; depth += 1) {
    const found = VAR.exec(now)
    if (found === null) return now
    const [whole, name = '', fallback] = found
    const own = layers.findLast(layer => layer[name] !== undefined)?.[name]
    const turned = turnedBy(name)
    const put =
      turned === undefined
        ? (own ?? root.get(name) ?? fallback?.trim() ?? '')
        : turned === scheme
          ? (fallback?.trim() ?? '')
          : ''
    now = now.replace(whole, put)
  }
  return now
}

/** Paints in the given page: the value with its names spelt out from the tokens and the sheets as written, on a hidden probe under the scheme, read back as red, green and blue. */
export function pagePaint(page: Document): Paint {
  const canvas = page.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  let root: ReadonlyMap<string, string> | undefined
  return (value, scheme, layers) => {
    if (pen === null) return undefined
    root ??= rootTexts(page)
    const probe = page.createElement('span')
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none'
    probe.style.colorScheme = scheme
    probe.style.color = expanded(value, scheme, layers, root)
    if (probe.style.color === '') return undefined
    page.body.append(probe)
    const computed = getComputedStyle(probe).color
    probe.remove()
    pen.clearRect(0, 0, 1, 1)
    pen.fillStyle = 'transparent'
    pen.fillStyle = computed
    pen.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data
    return a === 0 ? undefined : { r, g, b }
  }
}
