import { FactList, FactRow, InlineNotice } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { readMessageDetail } from '../model/message-detail.ts'

/** A message as it will go, every word of it, with whom it goes to and what it answers. */
export function MessageDetail({ value }: Readonly<{ value: string }>): JSX.Element {
  const message = readMessageDetail(value)
  if (message === null)
    return <InlineNotice tone="caution">读不出要发的是什么，看「条目」。</InlineNotice>
  const { to, outside, answers, text, files, lands } = message
  const isMade = files !== undefined
  return (
    <FactList>
      <FactRow term={isMade ? '交给' : '发给'}>
        {outside ? `${to}（${to.startsWith('#') ? '里面有公司外的人' : '公司外的人'}）` : to}
      </FactRow>
      {answers === null ? null : (
        <FactRow term={isMade ? '他要的' : '在回'}>
          <span className="im-words">{answers}</span>
        </FactRow>
      )}
      <FactRow term={isMade ? '交出去的' : '要说的'}>
        <span className="im-words">{text}</span>
      </FactRow>
      {isMade && files.length > 0 ? (
        <FactRow term="附件">
          <span className="im-words">{`${files.join('\n')}\n要你自己给他`}</span>
        </FactRow>
      ) : null}
      <FactRow term={isMade ? '放行之后' : '发出去之后'}>
        {isMade ? '由替你答话的助理转述给他，收不回来' : '收不回来'}
      </FactRow>
      {lands === true ? <FactRow term="它改的文件">跟着合进给他们看的工作区</FactRow> : null}
    </FactList>
  )
}
