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
