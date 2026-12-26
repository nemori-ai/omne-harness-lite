import type { WorkspaceFileEntryBody, WorkspaceFileHitBody } from '@omne-harness/workspace-protocol'
import { defineRenderPoint, type RenderPoint } from '@omne-harness/shell-contract'
import type { Answered, FilePosition, Skipped } from './model/file-reads.ts'

/** `gone`: there is nothing at the path. A reason is words for a person. */
export type ConventionRead<T> = Answered<T>

export type ConventionFile = Readonly<{ version: string; size: number; bytes: Uint8Array }>

export type ConventionListing = Readonly<{
  entries: readonly WorkspaceFileEntryBody[]
  /** Give it as `after` to read on; null when that was all. */
  next: string | null
}>

export type ConventionFind = Readonly<{
  by: 'name' | 'text'
  wanted: string
  /** What git ignores is looked through too. */
  everything?: boolean
  after?: FilePosition
  limit?: number
  signal?: AbortSignal
}>

/** `next`: where to go on when not all was looked through. `skipped`: what was left out, and why. */
export type ConventionFound = Readonly<{
  hits: readonly WorkspaceFileHitBody[]
  skipped: readonly Skipped[]
  next: FilePosition | null
}>

/** After `conflict` nothing was changed: `version` is what is there now, null when that is no file. After `unknown` it may have been: read again. */
export type ConventionDone =
  | Readonly<{ kind: 'done'; version: string | null }>
  | Readonly<{ kind: 'conflict'; version: string | null }>
  | Readonly<{ kind: 'gone' | 'unknown' }>
  | Readonly<{ kind: 'not-done'; reason: string }>

/** The files of the one directory. Every path is below it, its segments joined by `/`; the directory itself is `.`. One that leads out of it is not read and not written. */
export interface ConventionFiles {
  list(directory: string, after?: string | null): Promise<ConventionRead<ConventionListing>>
  /** The whole file, or the part asked for. */
  read(
    path: string,
    part?: Readonly<{ from: number; to: number }>,
  ): Promise<ConventionRead<ConventionFile>>
  find(asked: ConventionFind): Promise<ConventionRead<ConventionFound>>
  /** `over`: the version it was made from; null where no file should be yet. */
  write(path: string, content: string | Uint8Array, over: string | null): Promise<ConventionDone>
  makeDirectory(path: string): Promise<ConventionDone>
  /** Of a thing as it was listed: what has come in its place since is let be. */
  move(path: string, entry: WorkspaceFileEntryBody, to: string): Promise<ConventionDone>
  remove(path: string, entry: WorkspaceFileEntryBody): Promise<ConventionDone>
}

export type ConventionListener = Readonly<{
  /** Files may have changed: these, or null when it is not known which. */
  changed(paths: readonly string[] | null): void
  /** Told before `changed`. `to` is null when it went out of the directory. */
  moved(from: string, to: string | null): void
}>

export type ConventionShowing = Readonly<{
  path: string
  version: string
  chosen?: Readonly<{ text: string; lines: Readonly<{ from: number; to: number }> }>
}>

/** What a drawing of a directory by its convention is given. It is one object until the directory, or whether it can be written, is another. */
export type ConventionViewSubject = Readonly<{
  convention: string
  title: string
  /** The name of the workspace, and the directory in it: `.` is all of it. */
  workspace: string
  directory: string
  files: ConventionFiles
  /** Or why the person cannot write here, in words for them. */
  canWrite: true | string
  watch(listener: ConventionListener): () => void
  /** Where the person was: words of the drawing's own, kept on this device. `keep` answers false for more than 4 KB. */
  place: Readonly<{ was: string | null; keep(words: string): boolean }>
  /** What the person has in front of them: pointing the agent at something points at this. */
  showing(what: ConventionShowing | null): void
  /** Opens a file in a tab of its own; or why it was not, in words for the person. */
  open(path: string): Promise<true | string>
}>

export const CONVENTION_VIEW = 'workspace.convention-view'
export const CONVENTIONS_POINT = 'workspace.conventions'

export const conventionView: RenderPoint<ConventionViewSubject> = defineRenderPoint({
  name: CONVENTION_VIEW,
  title: '按约定看一个目录',
  key: 'the name of the convention, as the same plugin puts it on workspace.conventions of the server',
  summary:
    'How a directory that follows a convention is drawn, in one tab beside a session. Without a drawing it is shown as the files it holds.',
  keysFrom: CONVENTIONS_POINT,
  subject:
    'convention, title, workspace and directory: what is shown; files: list(directory, after), read(path, { from, to }), find({ by, wanted, after }), write(path, content, over), makeDirectory(path), move(path, entry, to), remove(path, entry), every path below the directory; a read answers { kind: "read", value }, { kind: "gone" } or { kind: "not-read", reason }; canWrite: true, or why not; watch({ changed(paths), moved(from, to) }), which answers how to stop; place: { was, keep(words) }; showing({ path, version, chosen: { text, lines } }), what the person has in front of them; open(path): a tab of its own',
  example: [
    '{"point":"workspace.convention-view","key":"recipe-box","module":"recipes.js","export":"recipes"}',
    'recipes.js:',
    'export const recipes = ({ React }) => {',
    '  const Recipes = ({ files, title }) => {',
    '    const [names, setNames] = React.useState([])',
    '    React.useEffect(() => {',
    "      void files.list('.').then(read => setNames(read.kind === 'read' ? read.value.entries.map(({ name }) => name) : []))",
    '    }, [files])',
    "    return React.createElement('ul', { 'aria-label': title }, names.map(name => React.createElement('li', { key: name }, name)))",
    '  }',
    '  return ({ subject }) => React.createElement(Recipes, subject)',
    '}',
  ].join('\n'),
})
