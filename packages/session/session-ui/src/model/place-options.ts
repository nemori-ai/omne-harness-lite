import type { ChoicesView } from './offered-choices.ts'
import { placeKey } from './place-memory.ts'
import type { DrbChoice, SelectedResource, WorkspaceChoice } from './workspace-selection.ts'

/** What a person can let a session work in, as the picker lists it. `why` is given when it cannot be picked now. */
export type PlaceOption = Readonly<{
  id: string
  kind: 'workspace' | 'drb'
  name: string
  path: string | null
  resource: SelectedResource | null
  why: string | null
}>
export type PlaceGroup = Readonly<{ label: string | null; options: readonly PlaceOption[] }>

const CANNOT = '现在用不了'

function workspaceOption(choice: WorkspaceChoice): PlaceOption {
  const { workspace, instance, label, path, note } = choice
  const resource = instance === null ? null : ({ kind: 'workspace', workspace, instance } as const)
  return {
    id: resource === null ? JSON.stringify([workspace]) : placeKey(resource),
    kind: 'workspace',
    name: label,
    path,
    resource,
    why: choice.selectable ? null : (note ?? CANNOT),
  }
}

function drbOption({ drb, label, selectable, note }: DrbChoice): PlaceOption {
  const resource = { kind: 'drb', drb } as const
  const why = selectable ? null : (note ?? CANNOT)
  return { id: placeKey(resource), kind: 'drb', name: label, path: null, resource, why }
}

const listed = <C>(view: ChoicesView<C>): readonly C[] =>
  view.kind === 'listed' ? view.choices : []

export const placeOptions = (
  workspaces: ChoicesView<WorkspaceChoice>,
  drbs: ChoicesView<DrbChoice>,
): readonly PlaceOption[] => [
  ...listed(workspaces).map(workspaceOption),
  ...listed(drbs).map(drbOption),
]

const WORDS = /[\s\-_./\\]+/u

/** How well a name or a path answers the words: the start of the name first, then the start of a word in it. */
function rankOf({ name, path }: PlaceOption, sought: string): number | null {
  const text = name.toLowerCase()
  if (text.startsWith(sought)) return 0
  if (text.split(WORDS).some(word => word.startsWith(sought))) return 1
  if (text.includes(sought)) return 2
  return (path ?? '').toLowerCase().includes(sought) ? 3 : null
}

function matching(
  options: readonly PlaceOption[],
  recent: readonly string[],
  sought: string,
): readonly PlaceOption[] {
  const usedAt = ({ id }: PlaceOption): number =>
    recent.includes(id) ? recent.indexOf(id) : recent.length
  return options
    .flatMap(option => {
      const rank = rankOf(option, sought)
      return rank === null ? [] : [{ option, rank }]
    })
    .sort(
      (one, other) =>
        Number(one.option.why !== null) - Number(other.option.why !== null) ||
        one.rank - other.rank ||
        usedAt(one.option) - usedAt(other.option),
    )
    .map(({ option }) => option)
}

/** With no words, those used last, then the rest by kind; with words, one list with the best answer first. */
export function placeGroups(
  options: readonly PlaceOption[],
  recent: readonly string[],
  query: string,
): readonly PlaceGroup[] {
  const sought = query.trim().toLowerCase()
  if (sought !== '') return [{ label: null, options: matching(options, recent, sought) }]
  const used = recent.flatMap(id => options.filter(option => option.id === id))
  const rest = (kind: PlaceOption['kind']) =>
    options.filter(option => option.kind === kind && !used.includes(option))
  return [
    { label: '最近用过', options: used },
    { label: '工作区', options: rest('workspace') },
    { label: 'DRB', options: rest('drb') },
  ].filter(group => group.options.length > 0)
}

/** The whole path of a directory a person wrote, or null while it is none. */
export function writtenDirectory(query: string): string | null {
  const text = query.trim()
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)[^/\\]/u.test(text) ? text : null
}
