import type { FileContent, FileDraft } from '@omne-harness/file-view-contract'
import type { OpenFile } from '../model/open-file.ts'
import type { FileDraftPort, FileViewGiven } from '../view-point.ts'
import { EditedText } from './edited-text.tsx'

type Opened = Readonly<{ file: OpenFile; state: FileDraft }>

/** The open file behind a port. The text of the application marks and merges line by line, which the port has no words for. */
const opened = new WeakMap<FileDraftPort, Opened>()

export function draftPortOf(
  { file, state }: Opened,
  port: Omit<FileDraftPort, 'type'>,
): FileDraftPort {
  const made: FileDraftPort = Object.freeze({
    ...port,
    type: (content: FileDraftPort['content']) => {
      if (port.isEditable) file.type(content)
    },
  })
  opened.set(made, { file, state })
  return made
}

/** Of another encoding it is still shown, to be read only; with a NUL in it, it is no text at all. */
export const isUndecodable = (content: FileContent): boolean =>
  typeof content !== 'string' && content.includes(0)

export function DraftedText({ draft, file: { name }, choose, goTo }: FileViewGiven) {
  const behind = draft === null ? undefined : opened.get(draft)
  if (draft === null || behind === undefined) return null
  if (isUndecodable(draft.content)) return <p role="status">文件无法解码。</p>
  return (
    <EditedText {...behind} name={name} isEditable={draft.isEditable} choose={choose} goTo={goTo} />
  )
}
