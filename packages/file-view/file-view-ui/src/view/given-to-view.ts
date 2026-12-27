import { extensionOf, kindOf } from '@omne-harness/file-kind'
import {
  bytesOf,
  shownContent,
  type FileRange,
  type FileSource,
  type SourceFacts,
} from '@omne-harness/file-view-contract'
import { useCallback, useMemo, useRef } from 'react'
import type { FileViewHost } from '../host.ts'
import type { OpenedFile, OpenFile } from '../model/open-file.ts'
import type { FileDraftPort, FileViewGiven } from '../view-point.ts'
import { draftPortOf } from './drafted-text.tsx'
import { TEXT } from './official-views.tsx'
import { PreviewTools } from './preview-tools.tsx'
import type { Way } from './use-way.ts'

export const UNKNOWN_TYPE = 'application/octet-stream'
export const knownByName = (name: string): string | undefined =>
  kindOf(extensionOf(name))?.mediaType

export type Drawing = Readonly<{
  id: number
  source: FileSource
  facts: SourceFacts
  file: OpenFile
  opened: OpenedFile | null
  way: Way
  isReadWhole: boolean
}>

type Lent = Readonly<{
  isTypedIn: boolean
  host: FileViewHost
  follow: (href: string) => void
  ownsSave: (owns: boolean) => void
  choose: FileViewGiven['choose']
  goTo: FileViewGiven['goTo']
}>

export const editsOf = ({ now }: Way): boolean =>
  now.kind === 'text' || (now.kind === 'view' && now.view.item.edits === true)

function useSeenFile({ source: { identity }, facts, opened }: Drawing): FileViewGiven['file'] {
  const { name, origin, bytes, scriptsOpen, mediaType: told } = facts
  const version = opened?.state.read.version ?? facts.version
  const mediaType = knownByName(name) ?? told ?? UNKNOWN_TYPE
  return useMemo(
    () => ({ identity, name, origin, bytes, version, scriptsOpen, mediaType }),
    [identity, name, origin, bytes, version, scriptsOpen, mediaType],
  )
}

/** The place a view left word of, by the way the file is opened in. */
function usePlace(way: string): FileViewGiven['place'] {
  const kept = useRef(new Map<string, string>())
  return useMemo(
    () => ({
      get was() {
        return kept.current.get(way) ?? null
      },
      keep: at => void kept.current.set(way, at),
    }),
    [way],
  )
}

function useDraftPort(
  { file, opened }: Drawing,
  isGiven: boolean,
  isEditable: boolean,
): FileDraftPort | null {
  const state = opened?.state ?? null
  return useMemo(
    () =>
      state === null || !isGiven
        ? null
        : draftPortOf({ file, state }, { content: shownContent(state), isEditable }),
    [file, state, isGiven, isEditable],
  )
}

/** All a view is told and handed, the same object until something in it changes; and the text to stand in for it. */
export function useGiven(
  drawing: Drawing,
  { isTypedIn, host, follow, ownsSave, choose, goTo }: Lent,
): Readonly<{ given: FileViewGiven; asWritten: FileDraftPort | null }> {
  const { id, file, opened, way, isReadWhole } = drawing
  const seen = useSeenFile(drawing)
  const place = usePlace(`${String(id)} ${way.nowKey ?? ''}`)
  const draft = useDraftPort(drawing, editsOf(way), isTypedIn)
  const asWritten = useDraftPort(drawing, way.toldAsText === 'yes', false)
  const read = useCallback((range: FileRange) => file.read().source.read(range), [file])
  const content = opened?.state.read.content ?? null
  const { now } = way
  const isGivenBytes = isReadWhole && now.kind === 'view' && now.view.item !== TEXT
  const bytes = useMemo(
    () => (isGivenBytes && content !== null ? bytesOf(content) : null),
    [isGivenBytes, content],
  )
  const given = useMemo(
    () => ({
      file: seen,
      before: null,
      bytes,
      read,
      draft,
      Tools: PreviewTools,
      place,
      ownsSave,
      follow,
      choose,
      goTo,
      host,
    }),
    [seen, bytes, read, draft, place, ownsSave, follow, choose, goTo, host],
  )
  return { given, asWritten }
}
