import {
  shownContent,
  type FileContent,
  type FileDraft,
  type LostLines,
  type SetAside,
} from '@omne-harness/file-view-contract'
import { CopyButton, InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import type { FileNote } from '../model/file-words.ts'
import type { OpenFile } from '../model/open-file.ts'
import { TwoVersions, Version } from './two-versions.tsx'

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

/** All of what was put aside, to be compared with and copied from. */
function AsideVersion({ file, aside }: Readonly<{ file: OpenFile; aside: SetAside }>) {
  const [content, setContent] = useState<FileContent | 'reading' | null>('reading')
  useEffect(() => {
    let live = true
    void file.readAside(aside).then(read => {
      if (live) setContent(read)
    })
    return () => {
      live = false
    }
  }, [file, aside])
  if (content === 'reading') return <LoadingState label="正在读被盖掉的那一份…" />
  if (typeof content !== 'string')
    return (
      <p role="status">{content === null ? '现在读不到那一份' : '那一份不是文字，没法在这里看'}</p>
    )
  return (
    <div className="omne-two-versions" role="group" aria-label="被盖掉的那一份">
      <Version name="被盖掉的那一份" text={content} />
      <div className="omne-two-versions-acts">
        <CopyButton
          value={() => content}
          label="复制这一份"
          copiedLabel="已复制"
          failedLabel="没有复制成"
          size="icon-compact"
        />
      </div>
    </div>
  )
}

/** The one line under the head, with what can be done about it. */
export function FileNotice({
  file,
  state,
  note,
}: Readonly<{ file: OpenFile; state: FileDraft | null; note: FileNote }>) {
  const [seen, see] = useState<SetAside | null>(null)
  const action = (): Readonly<{ label: string; onClick: () => void }> | undefined => {
    if (note.act === 'see-overlap')
      return { label: '去选', onClick: () => file.pointTo(note.overlap) }
    if (note.act === 'see-aside')
      return seen?.id === note.aside.id
        ? { label: '收起', onClick: () => see(null) }
        : { label: '看被盖掉的那一份', onClick: () => see(note.aside) }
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
      {note.act === 'see-aside' && seen?.id === note.aside.id ? (
        <AsideVersion file={file} aside={seen} />
      ) : null}
    </>
  )
}
