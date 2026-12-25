import type {
  AppIdentity,
  ElementInfo,
  Reading,
  WindowInfo,
  WindowRef,
} from '@omne-harness/computer-contract'
import type { AppRun, Look, SeenElement, SeenWindow } from './eyes.ts'
import type { Judged } from './rules.ts'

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
  if (!seen.elements.some(worthTelling)) return 'none'
  return seen.complete ? 'whole' : 'partial'
}

export const worthTelling = ({ role, name, value }: Omit<SeenElement, 'id'>): boolean =>
  role !== 'scroll bar' && (name !== '' || (value ?? '') !== '')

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
