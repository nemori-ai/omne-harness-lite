import { useState } from 'react'
import {
  Button,
  FactList,
  FactRow,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
} from '@omne-harness/ui-kit'
import { shellPageAsk } from './parts.ts'
import type { PageAsk } from './page-version.ts'

const when = (time: string): string => time.replace('T', ' ').slice(0, 16)

/** The choice beside the told note that asks: when to switch and what switching now does, who published it and when; the note itself says what it is. */
export function PageAskChoice(props: {
  ask: PageAsk
  choose(choice: 'now' | 'later'): Promise<boolean>
  chosen(): void
}) {
  const [waiting, setWaiting] = useState<'now' | 'later'>()
  const [failed, setFailed] = useState(false)
  const pick = async (choice: 'now' | 'later'): Promise<void> => {
    setWaiting(choice)
    setFailed(false)
    const done = await props.choose(choice).catch(() => false)
    setWaiting(undefined)
    if (done) props.chosen()
    else setFailed(true)
  }
  const { ask } = props
  return (
    <div className="shell-page-ask" {...shellPageAsk.props}>
      <PopoverHeader>
        <PopoverTitle>什么时候换</PopoverTitle>
        <PopoverDescription>现在换会重新载入界面。</PopoverDescription>
      </PopoverHeader>
      <FactList aria-label="这一版">
        <FactRow term="发布">{ask.publisher}</FactRow>
        <FactRow term="时间">{when(ask.time)}</FactRow>
      </FactList>
      {failed ? <p role="status">没有选上，再选一次</p> : null}
      <div className="shell-page-ask-actions">
        <Button
          data-initial-focus=""
          disabled={waiting !== undefined}
          onClick={() => void pick('now')}
        >
          现在换
        </Button>
        <Button
          variant="outline"
          disabled={waiting !== undefined}
          onClick={() => void pick('later')}
        >
          空闲时换
        </Button>
      </div>
    </div>
  )
}
