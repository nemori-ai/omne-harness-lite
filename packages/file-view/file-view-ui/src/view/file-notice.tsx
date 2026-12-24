import { InlineNotice } from '@omne-harness/ui-kit'
import { shownContent, type FileDraft, type LostLines } from '@omne-harness/file-view-contract'
import type { FileNote } from '../model/file-words.ts'
import type { OpenFile } from '../model/open-file.ts'
import { TwoVersions } from './two-versions.tsx'

const linesOfText = (text: string): readonly string[] => text.split(/(?<=\n)/u)

function LostVersions({
  file,
  state,
  lost,
}: Readonly<{ file: OpenFile; state: FileDraft; lost: LostLines }>) {
  const content = shownContent(state)
  const { start, count } = lost.draft
  const now =
    typeof content === 'string'
      ? linesOfText(content)
          .slice(start, start + count)
          .join('')
      : ''
  return (
    <TwoVersions
      mine={lost.mine}
      now={now}
      by={lost.by}
      acts={[
        { label: '放回去', run: () => file.putBack(lost.id) },
        { label: '不用了', run: file.letBe },
      ]}
    />
  )
}

/** The one line under the head, with what can be done about it. */
export function FileNotice({
  file,
  state,
  note,
}: Readonly<{ file: OpenFile; state: FileDraft | null; note: FileNote }>) {
  const action = (): Readonly<{ label: string; onClick: () => void }> | undefined => {
    if (note.act === 'see-overlap')
      return { label: '去选', onClick: () => file.pointTo(note.overlap) }
    if (note.act === 'give-up-unreadable')
      return { label: '不要它了', onClick: () => void file.giveUpUnreadable() }
    return undefined
  }
  const offered = action()
  return (
    <>
      <InlineNotice tone={note.tone} role="status" {...(offered && { action: offered })}>
        <p>{note.text}</p>
      </InlineNotice>
      {note.act === 'put-back' && state !== null ? (
        <LostVersions file={file} state={state} lost={note.lost} />
      ) : null}
    </>
  )
}
