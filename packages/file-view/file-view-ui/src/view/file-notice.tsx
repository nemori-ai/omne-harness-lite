import {
  type FileContent,
  type FileDraft,
  type LostLines,
  type SetAside,
} from '@omne-harness/file-view-contract'
import { CopyButton, InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import type { FileNote } from '../model/file-words.ts'
import type { OpenFile } from '../model/open-file.ts'
import { linesIn, readable } from './draft-marks.ts'
import { OpenOverlap } from './edited-text.tsx'
import { TwoVersions, Version } from './two-versions.tsx'

function LostVersions({
  file,
  state,
  lost,
}: Readonly<{ file: OpenFile; state: FileDraft; lost: LostLines }>) {
  return (
    <TwoVersions
      mine={lost.mine}
      now={linesIn(readable(state.read.content), lost.now)}
      by={lost.by}
      acts={[
        { label: '放回去', run: () => file.putBack(lost.id) },
        { label: '不用了', run: file.letBe },
      ]}
    />
  )
}

/** All of what was put aside, to be compared with and copied from. */
function AsideVersion({
  file,
  aside,
  name,
}: Readonly<{ file: OpenFile; aside: SetAside; name: string }>) {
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
  if (content === 'reading') return <LoadingState label={`正在读${name}…`} />
  if (typeof content !== 'string')
    return (
      <p role="status">{content === null ? '现在读不到那一份' : '那一份不是文字，没法在这里看'}</p>
    )
  return (
    <div className="omne-two-versions">
      <Version name={name} text={content} />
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
  showsOverlaps,
}: Readonly<{
  file: OpenFile
  state: FileDraft | null
  note: FileNote
  /** The view has no place of its own for the two versions. */
  showsOverlaps: boolean
}>) {
  const [seen, see] = useState<string | null>(null)
  const [overlap, openOverlap] = useState<number | null>(null)
  const asides = note.act === 'see-aside' ? note.asides : []
  const [first, ...more] = asides
  const wanted = asides.map(({ aside }) => aside.id).join(' ')
  const action = (): Readonly<{ label: string; onClick: () => void }> | undefined => {
    if (note.act === 'see-overlap')
      return {
        label: '去选',
        onClick: () => (showsOverlaps ? openOverlap(note.overlap) : file.pointTo(note.overlap)),
      }
    if (first !== undefined)
      return seen === wanted
        ? { label: '收起', onClick: () => see(null) }
        : {
            label: more.length === 0 ? `看${first.name}` : `看这 ${String(asides.length)} 份`,
            onClick: () => see(wanted),
          }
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
      {showsOverlaps && state !== null ? (
        <OpenOverlap file={file} state={state} open={overlap} chosen={() => openOverlap(null)} />
      ) : null}
      {seen === wanted
        ? asides.map(({ aside, name }) => (
            <AsideVersion key={aside.id} file={file} aside={aside} name={name} />
          ))
        : null}
    </>
  )
}
