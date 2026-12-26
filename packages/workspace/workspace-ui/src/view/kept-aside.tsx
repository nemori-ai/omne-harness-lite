import {
  CopyButton,
  InlineNotice,
  LoadingState,
  type InlineNoticeProps,
} from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import type { KeptAside } from '../model/directory-conventions.ts'

const NAMES = {
  overwritten: '被盖掉的那一份',
  leftover: '当时留下的那一份',
} as const satisfies Record<KeptAside['what'], string>

export type AsideReader = (id: string) => Promise<string | null>

function KeptText({ id, name, read }: Readonly<{ id: string; name: string; read: AsideReader }>) {
  const [found, setRead] = useState<Readonly<{ text: string | null }> | null>(null)
  useEffect(() => {
    let isLive = true
    void read(id).then(text => (isLive ? setRead({ text }) : undefined))
    return () => void (isLive = false)
  }, [id])
  if (found === null) return <LoadingState label={`正在读${name}…`} />
  const { text } = found
  if (text === null) return <p role="status">现在读不到那一份。</p>
  return (
    <div className="workspace-file-kept" role="group" aria-label={name}>
      <pre>{text}</pre>
      <CopyButton
        value={() => text}
        label="复制这一份"
        copiedLabel="已复制"
        failedLabel="没有复制成"
        size="icon-compact"
      />
    </div>
  )
}

/** What others wrote at the same moment is told of, and can be seen: nobody has to find out later that it went. */
export function KeptAsides({
  file,
  aside,
  read,
  ...notice
}: Readonly<{ file: string; aside: readonly KeptAside[]; read: AsideReader }> &
  Pick<InlineNoticeProps, 'onDismiss' | 'dismissLabel'>) {
  const [isSeen, see] = useState(false)
  const [first, ...more] = aside
  if (first === undefined) return null
  const isOverwritten = aside.some(({ what }) => what === 'overwritten')
  const label = more.length === 0 ? `看${NAMES[first.what]}` : `看这 ${String(aside.length)} 份`
  return (
    <>
      <InlineNotice
        {...notice}
        tone={isOverwritten ? 'caution' : 'neutral'}
        role="status"
        action={{ label: isSeen ? '收起' : label, onClick: () => see(!isSeen) }}
      >
        <p>
          {isOverwritten
            ? `同一时刻别人也改了${file}，他那一份没有丢。`
            : `${file}上一次改到一半停下过，当时留下的一份另外放着。`}
        </p>
      </InlineNotice>
      {isSeen
        ? aside.map(({ id, what }) => <KeptText key={id} id={id} name={NAMES[what]} read={read} />)
        : null}
    </>
  )
}
