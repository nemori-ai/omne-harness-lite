import {
  list,
  type Contract,
  type DeclaredShape,
  type Registry,
  type Scope,
} from '@omne-harness/dynamis'
import type { ReactNode } from 'react'
import { choiceContract, type DrawingField } from './placement.ts'
import type { Declared, PointDeclarer } from './point.ts'

/** Who put a drawing: the application itself, or a plugin of the tenant by its name. */
export type PutBy = Readonly<{ kind: 'official' }> | Readonly<{ kind: 'plugin'; name: string }>

/** Why the drawing that was named is not what is drawn. */
export type NotDrawn =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'conflict'; by: readonly PutBy[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  | Readonly<{ kind: 'threw'; by: PutBy; title: string; reason: string }>

/** What a named drawing is given. `generic` draws what the host draws without it, for a drawing that wants it inside. */
export type ChoiceDrawing<S> = Readonly<{
  scope: string | undefined
  subject: S
  generic: () => ReactNode
}>

export type ChoiceItem<S = never, C = unknown> = Readonly<{
  id: string
  title: string
  render: (given: ChoiceDrawing<S>) => ReactNode
}> &
  C

export type Choice<S = never, C = unknown> = Readonly<{
  key: string
  id: string
  title: string
  by: PutBy
  item: ChoiceItem<S, C>
}>

export type ChoiceConflict = Readonly<{ key: string; id: string; by: readonly PutBy[] }>

export type Choices<S = never, C = unknown> =
  | Readonly<{
      kind: 'read'
      choices: readonly Choice<S, C>[]
      conflicts: readonly ChoiceConflict[]
    }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type ChoicePutter = Readonly<{
  /** The same drawing on each of the keys, in one step. */
  putChoice: (
    point: string,
    keys: readonly string[],
    item: ChoiceItem,
    lock?: true,
  ) => () => unknown
}>

export type ChoiceReader = Readonly<{
  choicesAt: (point: string, keys: readonly string[]) => Choices
}>

/** Which of the drawings on a point: one key, and one of the ids on it. */
export type ChoiceSpot = Readonly<{ key: string; id: string }>

export type ChoiceDrawer = Readonly<{
  drawnChoice: (
    point: string,
    spot: ChoiceSpot,
    subject: unknown,
    generic: (why: NotDrawn | null) => ReactNode,
  ) => ReactNode
}>

export type ChoicePoint<S, C = unknown> = Declared &
  Readonly<{
    name: string
    put: (
      shell: ChoicePutter,
      keys: string | readonly string[],
      item: ChoiceItem<S, C>,
      options?: Readonly<{ lock?: true }>,
    ) => () => unknown
    /** The drawings on these keys: in the order of the keys, then of their ids. It never tells who came first. */
    choices: (shell: ChoiceReader, keys: readonly string[]) => Choices<S, C>
    /** Draws the one that was named; `generic` draws in its place and is told why, null when the drawing asked for it. */
    draw: (
      shell: ChoiceDrawer,
      spot: ChoiceSpot,
      subject: S,
      generic: (why: NotDrawn | null) => ReactNode,
    ) => ReactNode
  }>

/** `subject` is one sentence on what a drawing is given; `carries` is what else a drawing says to the host. */
export type ChoicePointDeclaration = Readonly<{
  name: string
  key: string
  keyShape?: DeclaredShape
  title: string
  summary: string
  subject: string
  example: string
  carries?: Readonly<Record<string, DrawingField>>
}>

/** A point whose host draws one of several drawings of a key, the one it names. */
export function defineChoicePoint<S, C = unknown>(
  declaration: ChoicePointDeclaration,
): ChoicePoint<S, C> {
  const { name } = declaration
  const contract: Contract = choiceContract(declaration)
  return {
    name,
    contract,
    declare: (shell: PointDeclarer) => shell.declare(contract),
    put: (shell, keys, item, options = {}) =>
      shell.putChoice(name, [keys].flat(), item as unknown as ChoiceItem, options.lock),
    choices: (shell, keys) => shell.choicesAt(name, keys) as unknown as Choices<S, C>,
    draw: (shell, spot, subject, generic) => shell.drawnChoice(name, spot, subject, generic),
  }
}

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

/** What stands on these keys for one asker. `putBy` says who a fiber is. */
export function choicesOn(
  registry: Registry,
  point: string,
  keys: readonly string[],
  asker: Scope,
  putBy: (fiber: string | undefined) => PutBy,
): Choices {
  const choices: Choice[] = []
  const conflicts: ChoiceConflict[] = []
  for (const key of new Set(keys)) {
    const read = list<ChoiceItem>(registry, point, key, asker)
    if (read.kind !== 'read') return { kind: 'unavailable', reason: read.detail }
    const here = read.items.map(({ entry, holders }) => ({
      key,
      id: entry.id,
      title: entry.item.title,
      by: putBy(holders[0]?.fiber),
      item: entry.item,
    }))
    choices.push(...here.sort((left, right) => byText(left.id, right.id)))
    const two = read.conflicts.map(entries => ({
      key,
      id: entries[0]?.id ?? '',
      by: entries
        .map(entry => entry.instance.fiber)
        .sort(byText)
        .map(putBy),
    }))
    conflicts.push(...two.sort((left, right) => byText(left.id, right.id)))
  }
  return { kind: 'read', choices, conflicts }
}

/** The drawing a host named, or why it is not there. */
export function namedChoice(read: Choices, { key, id }: ChoiceSpot): Choice | NotDrawn {
  if (read.kind === 'unavailable') return read
  const found = read.choices.find(each => each.key === key && each.id === id)
  if (found !== undefined) return found
  const torn = read.conflicts.find(each => each.key === key && each.id === id)
  return torn === undefined ? { kind: 'absent' } : { kind: 'conflict', by: torn.by }
}

const samePut = (left: PutBy, right: PutBy): boolean =>
  left.kind === 'plugin' && right.kind === 'plugin'
    ? left.name === right.name
    : left.kind === right.kind

/** Two readings are one when they offer the same drawings and tell the same conflicts. */
export function sameChoices(left: Choices, right: Choices): boolean {
  if (left.kind === 'unavailable' || right.kind === 'unavailable')
    return JSON.stringify(left) === JSON.stringify(right)
  return (
    left.choices.length === right.choices.length &&
    left.choices.every((each, at) => {
      const other = right.choices[at]
      return each.item === other?.item && each.key === other.key && samePut(each.by, other.by)
    }) &&
    JSON.stringify(left.conflicts) === JSON.stringify(right.conflicts)
  )
}
