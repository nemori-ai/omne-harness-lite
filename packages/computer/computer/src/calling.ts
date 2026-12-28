import type { ActStep, Called, Spot } from '@omne-harness/computer-contract'
import type { SeenElement } from './eyes.ts'
import type { HandSpot } from './hands.ts'
import { plain } from './telling.ts'
import { WRITABLE } from './ways.ts'

export const isCalled = (spot: Spot | HandSpot | undefined): spot is Called =>
  typeof spot === 'object' && 'called' in spot

/** Only tells something, or holds others: with an element of the same words that does something, that one is meant. */
const TELLS: ReadonlySet<string> = new Set([
  'static text',
  'heading',
  'group',
  'image',
  'web area',
  'cell',
  'row',
  'hosting view',
])
const FITS: Readonly<Partial<Record<ActStep['do'], (role: string) => boolean>>> = {
  fill: role => WRITABLE.has(role) || role === 'password field',
  pick: role => role === 'pop up button',
}

/** The elements of a window that somebody means by some words, for this sort of step: one, or it is not known which. */
export function meant(
  elements: readonly SeenElement[],
  { called, role }: Called,
  step: ActStep['do'],
): readonly SeenElement[] {
  const wanted = plain(called)
  const fits = FITS[step] ?? (() => true)
  const all = elements.filter(one => fits(one.role) && (role === null || one.role === role))
  const words = (one: SeenElement) => [one.name, one.value ?? ''].map(plain)
  const exact = all.filter(one => words(one).includes(wanted))
  const near = exact.length > 0 ? exact : all.filter(one => words(one).join('\n').includes(wanted))
  const does = near.filter(one => !TELLS.has(one.role))
  return does.length > 0 ? does : near
}

type Aimed = Readonly<{ those: readonly SeenElement[] }> &
  (Readonly<{ kind: 'none' | 'several' }> | Readonly<{ kind: 'at'; spots: readonly HandSpot[] }>)

/** Where a step goes, once each that goes by its words is one element; `those`: what the words meant. */
export function aimed(
  spots: readonly (HandSpot | Called | undefined)[],
  elements: readonly SeenElement[],
  step: ActStep['do'],
): Aimed {
  const found = spots.map(spot => (isCalled(spot) ? meant(elements, spot, step) : null))
  const several = found.find(those => those !== null && those.length > 1)
  if (several != null) return { kind: 'several', those: several }
  if (found.some(those => those?.length === 0)) return { kind: 'none', those: [] }
  const byId = (spot: HandSpot | Called | undefined, at: number) =>
    isCalled(spot) ? { element: found[at]![0]!.id } : spot!
  return { kind: 'at', those: found.flatMap(those => those ?? []), spots: spots.map(byId) }
}
