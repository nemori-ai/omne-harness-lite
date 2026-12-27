import type {
  AppIdentity,
  ElementInfo,
  Reading,
  WindowInfo,
  WindowRef,
} from '@omne-harness/computer-contract'
import type { AppRun, Look, SeenElement, SeenWindow } from './eyes.ts'
import type { Judged } from './rules.ts'
import { WRITABLE } from './ways.ts'

export type Known = Readonly<{ run: AppRun; judged: Judged }>
export type Seen = Extract<Look, { kind: 'seen' }>

export const identityOf = ({ run, judged }: Known): AppIdentity => ({
  key: run.app.key,
  name: run.app.name,
  class: judged.class,
})

export const infoOf = (ref: WindowRef, { title, width, height }: SeenWindow): WindowInfo => ({
  window: ref,
  title,
  width,
  height,
})

export const named = (
  held: Readonly<{ ref: WindowRef }>,
  elements: readonly SeenElement[],
): readonly ElementInfo[] =>
  elements.map(({ id, ...rest }) => ({ ref: `${held.ref}:${id}`, ...rest }))

export function readingOf(seen: Seen): Reading {
  if (seen.building) return 'building'
  if (!seen.elements.some(says)) return 'none'
  return seen.complete ? 'whole' : 'partial'
}

const says = ({ role, name, value }: Omit<SeenElement, 'id'>): boolean =>
  role !== 'scroll bar' && (name !== '' || (value ?? '') !== '')
/** Where something can be written it is worth telling also while it is empty and has no name. */
export const worthTelling = (element: Omit<SeenElement, 'id'>): boolean =>
  WRITABLE.has(element.role) || says(element)

/** As a person types it: applications write with spaces and hyphens that do not break, and marks nobody sees. */
export const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .replaceAll(/\p{Cf}/gu, '')
    .replaceAll(/\p{Pd}/gu, '-')
    .trim()
    .toLowerCase()

export const wordsOf = ({ name, value }: ElementInfo): string =>
  value === null || value === '' || value === name
    ? name
    : name === ''
      ? value
      : `${name}: ${value}`

export const structureLine = (item: ElementInfo): string =>
  `${'  '.repeat(item.depth)}${item.role} ${JSON.stringify(item.name)} ref=${item.ref}${item.value === null ? '' : ` value=${JSON.stringify(item.value)}`}${item.states.length === 0 ? '' : ` ${item.states.join(' ')}`}`
