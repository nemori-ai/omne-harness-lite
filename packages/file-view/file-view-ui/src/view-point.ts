import {
  VIEW_KEY,
  type FileContent,
  type FileRange,
  type SourceFacts,
  type SourceRead,
} from '@omne-harness/file-view-contract'
import { defineChoicePoint, type ChoiceItem } from '@omne-harness/shell-contract'
import type { ComponentType, ReactNode } from 'react'
import type { FileViewHost } from './host.ts'

export type SeenFile = Omit<SourceFacts, 'access' | 'doubt' | 'remark' | 'mediaType'> &
  Readonly<{
    identity: string
    mediaType: string
  }>

/** What the person has typed in the file and not saved. Another object once it changed, by them or by others. */
export type FileDraftPort = Readonly<{
  content: FileContent
  /** False while the source takes nothing: then nothing typed is kept. */
  isEditable: boolean
  type: (content: FileContent) => void
}>

export type Chosen = Readonly<{
  text: string
  lines?: Readonly<{ from: number; to: number }>
  place?: string
}>

export type GoTo = Readonly<{ from: number; to: number; turn: object }>

export type ComparedWith = Readonly<{ file: SeenFile; bytes: Uint8Array | null }>

export type FileViewGiven = Readonly<{
  file: SeenFile
  before: ComparedWith | null
  /** All of the file, checked to be the version `file` names; none for a view that reads by parts. */
  bytes: Uint8Array | null
  read: (range: FileRange) => Promise<SourceRead>
  draft: FileDraftPort | null
  Tools: ComponentType<Readonly<{ children: ReactNode }>>
  /** Where the person was: a few words of the view's own, handed back when it is drawn anew. */
  place: Readonly<{ was: string | null; keep: (place: string) => void }>
  ownsSave: (owns: boolean) => void
  follow: (href: string) => void
  choose: (chosen: Chosen | null) => void
  goTo: GoTo | null
  host: FileViewHost
}>

export type FileViewSays = Readonly<{
  /** `whole`, when it says nothing: it is given all of the file, and none of one too large to preview. */
  reads?: 'whole' | 'parts'
  edits?: boolean
  mergesByLines?: boolean
  compares?: boolean
  /** It is there to be picked, and is not what a file opens in. */
  spare?: boolean
}>

export type FileView = ChoiceItem<FileViewGiven, FileViewSays>

const EXAMPLE = [
  '{"point":"file-view.views","key":".ini","id":"ini-table","title":"设置表","module":"ini.js","export":"view"}',
  'ini.js:',
  "export const view = ({ React }) => ({ id: 'ini-table', title: '设置表', render: ({ subject }) => {",
  "  const rows = new TextDecoder().decode(subject.bytes).split('\\n').filter(line => line.includes('='))",
  "  return React.createElement('table', null, React.createElement('tbody', null, rows.map((line, at) =>",
  "    React.createElement('tr', { key: at }, line.split('=').map((cell, n) =>",
  "      React.createElement('td', { key: n }, cell))))))",
  '} })',
].join('\n')

const said = (values: readonly (string | boolean)[], says: string) => ({
  shape: { kind: 'literal', values } as const,
  says,
})

export const fileViews = defineChoicePoint<FileViewGiven, FileViewSays>({
  name: 'file-view.views',
  title: '文件的画法',
  summary:
    'How a kind of file is drawn, wherever a file is opened: beside a session, in a message, from a workspace. A plugin puts one per kind of file, and the person picks among those of a file with 用别的打开.',
  key: 'one kind of file, in lower case: an ending with its dot (".excalidraw", ".excalidraw.md"), a whole name ("name:makefile"), a media type ("type:image/png") or a family of them ("type:image/*"). The more specific key wins. Write one member per kind, all naming the same module',
  keyShape: {
    kind: 'pattern',
    pattern: VIEW_KEY,
    says: 'an ending with its dot, name:<whole name>, type:<media type> or type:<family>/*, in lower case',
  },
  subject:
    'file: identity, name, origin, mediaType, bytes, version, scriptsOpen; bytes: all of the file as a Uint8Array, null when reads is "parts"; read({ from, to }): answers { kind: "read", bytes }, "changed", "gone" or "unreadable" with a reason; draft: { content, isEditable, type(content) } when edits is true, else null; Tools: a component whose children stand on the row over the file; place: { was, keep(text) }; before: { file, bytes } of the version to compare with while two are compared and compares is true, else null; ownsSave(true) while the view saves by itself; follow(href); choose({ text, lines: { from, to } or place: words }) when the person chose something, choose(null) once they have not; host: what the application lends',
  example: EXAMPLE,
  carries: {
    reads: said(
      ['whole', 'parts'],
      '"parts" to read ranges of the file itself, however large it is; "whole" or left out to be given all of it',
    ),
    edits: { shape: { kind: 'boolean' }, says: 'true when a person can change the file in it' },
    mergesByLines: {
      shape: { kind: 'boolean' },
      says: 'false when what it edits cannot be merged line by line',
    },
    compares: {
      shape: { kind: 'boolean' },
      says: 'true when it can show what changed between two versions of a file by itself',
    },
    spare: {
      shape: { kind: 'boolean' },
      says: 'true to be there to pick, and not what a file opens in while another of the application is',
    },
  },
})
