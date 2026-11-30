import type { Registry } from '@omne-harness/dynamis'
import { TOKENS_POINT } from './change.ts'

/** A colour as the page paints it: red, green and blue from 0 to 255. */
export type Painted = Readonly<{ r: number; g: number; b: number }>

/** The colours a look may not take for its own, and what each one says (visual standard: amber is only "waiting for you", red only failure and the last step that cannot be undone). */
export const RESERVED_TOKENS = {
  '--omne-caution-ink': 'waiting',
  '--omne-danger-ink': 'failure',
} as const

export type Reserved = keyof typeof RESERVED_TOKENS

/** The colours of a look that mark what a person can do: the action colour and the focus ring. */
export const ACTION_TOKENS = ['--omne-accent', '--omne-line-focus'] as const

export type ActionToken = (typeof ACTION_TOKENS)[number]

/** How near is too near, in OKLab: a hue within `hue` degrees when both colours carry at least `chroma`, or any two colours within `distance`. */
export const NEAR_RESERVED = { hue: 30, chroma: 0.04, distance: 0.05 } as const

/** How far one colour is from another: the OKLab distance, and the hue apart in degrees when both carry colour. */
export type Apart = Readonly<{ distance: number; hue: number | null }>

const linear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function oklab({ r, g, b }: Painted): readonly [number, number, number] {
  const [R, G, B] = [linear(r), linear(g), linear(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function apart(one: Painted, other: Painted): Apart {
  const [l1, a1, b1] = oklab(one)
  const [l2, a2, b2] = oklab(other)
  const distance = Math.hypot(l1 - l2, a1 - a2, b1 - b2)
  const coloured = Math.min(Math.hypot(a1, b1), Math.hypot(a2, b2)) >= NEAR_RESERVED.chroma
  if (!coloured) return { distance, hue: null }
  const turn = Math.abs(Math.atan2(b1, a1) - Math.atan2(b2, a2)) * (180 / Math.PI)
  return { distance, hue: Math.min(turn, 360 - turn) }
}

/** The tokens one module put, by the part they are written on, read off the registry. */
export function tokensPutBy(
  registry: Registry,
  by: (fiber: string) => boolean,
): Readonly<Record<string, Readonly<Record<string, string>>>> {
  const put: Record<string, Readonly<Record<string, string>>> = {}
  for (const { point, key, item, instance } of registry.placed) {
    if (point !== TOKENS_POINT || !by(instance.fiber)) continue
    const tokens = (item as { tokens?: unknown } | null)?.tokens
    if (typeof tokens !== 'object' || tokens === null) continue
    put[key] = Object.fromEntries(
      Object.entries(tokens).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  }
  return put
}

export const tooNear = ({ distance, hue }: Apart): boolean =>
  distance < NEAR_RESERVED.distance || (hue !== null && hue < NEAR_RESERVED.hue)
