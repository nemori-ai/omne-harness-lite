import { FactList, FactRow, InlineNotice } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { readMessageDetail } from '../model/message-detail.ts'

/** A message as it will go, every word of it, with whom it goes to and what it answers. */
export function MessageDetail({ value }: Readonly<{ value: string }>): JSX.Element {
  const message = readMessageDetail(value)
  if (message === null)
    return <InlineNotice tone="caution">读不出要发的是什么，看「条目」。</InlineNotice>
  const { to, outside, answers, text } = message
  return (
    <FactList>
      <FactRow term="发给">
        {outside ? `${to}（${to.startsWith('#') ? '里面有公司外的人' : '公司外的人'}）` : to}
      </FactRow>
      {answers === null ? null : (
        <FactRow term="在回">
          <span className="im-words">{answers}</span>
        </FactRow>
      )}
      <FactRow term="要说的">
        <span className="im-words">{text}</span>
      </FactRow>
      <FactRow term="发出去之后">收不回来</FactRow>
    </FactList>
  )
}
