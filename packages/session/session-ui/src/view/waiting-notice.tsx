import { Disclosure, InlineNotice, RetryIcon } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import type { Item } from '../model/conversation.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { HistoryEntry } from '../model/content.ts'
import {
  canRetry,
  causeSentence,
  waitsAtHandoff,
  type Cause,
  type Retry,
  type Waiting,
} from '../model/waiting.ts'
import { sessionTranscriptFailure } from '../parts.ts'

export const NOTHING_PENDING = '发一条新消息让它接着做。'
export const RETRY_FAILED = '重试也没有成功。'

export function waitingAnchor(items: readonly Item[], waiting: Waiting | null): string | null {
  const fact = waiting?.fact
  if (fact?.kind !== 'waiting') return null
  const stands = (item: Item): boolean =>
    item.kind === 'marker' && (item.failedRun === fact.run || item.after === fact.run)
  return items.findLast(stands)?.key ?? null
}

/** Why a run left the session waiting: the reason in the failure's tone, then in body ink what is left; 详情, and 重试 while a failed run left inputs. */
export function WaitingNotice({
  waiting,
  entries,
  driver,
  failure,
  still = false,
  retried = false,
  queue = null,
}: {
  readonly waiting: Waiting | null
  readonly entries: readonly HistoryEntry[]
  readonly driver: SessionDriver
  /** What the domain that knows this reason puts under it: how to set it right. */
  readonly failure?: (cause: Cause) => ReactNode
  readonly still?: boolean
  readonly retried?: boolean
  readonly queue?: ReactNode
}) {
  const fact = waiting?.fact
  if (waiting === null || fact?.kind !== 'waiting') return null
  const retry = waiting.retry
  const left = canRetry(waiting, entries)
  const detail = fact.cause?.detail ?? null
  return (
    <section
      className="omne-waiting"
      {...sessionTranscriptFailure.props}
      role="status"
      aria-label={waitsAtHandoff(waiting, entries) ? '工作停下来了' : '这一轮失败了'}
    >
      <InlineNotice
        tone="danger"
        role="status"
        still={still}
        title={causeSentence(fact.cause)}
        {...(detail === null ? {} : { detail })}
        {...(left
          ? {
              action: {
                label: retry.kind === 'unknown' ? '再问一次' : '重试',
                onClick: () => driver.retry(),
                icon: RetryIcon,
              },
            }
          : {})}
      >
        {retried ? <p className="omne-waiting-body">{RETRY_FAILED}</p> : null}
        {left ? (
          <Left pending={fact.pending} retry={retry} queue={queue} />
        ) : (
          <p className="omne-waiting-body">{NOTHING_PENDING}</p>
        )}
        {fact.cause === null || failure === undefined ? null : (
          <div className="omne-waiting-remedy">{failure(fact.cause)}</div>
        )}
      </InlineNotice>
    </section>
  )
}

function Left({
  pending,
  retry,
  queue,
}: {
  readonly pending: number
  readonly retry: Retry
  readonly queue: ReactNode
}) {
  return (
    <>
      <p className="omne-waiting-body">
        还没处理的话都没有丢。按「重试」让它带着接着做，也可以发一条新消息。
      </p>
      <Disclosure label={`还有 ${pending} 条消息没有处理`} className="omne-waiting-body">
        {queue}
      </Disclosure>
      {retry.kind === 'unknown' ? (
        <p className="omne-waiting-note">不知道重试成没成，可以再问一次。</p>
      ) : null}
      {retry.kind === 'idle' && retry.notice !== null ? (
        <p className="omne-waiting-note">{retry.notice.text}</p>
      ) : null}
    </>
  )
}
