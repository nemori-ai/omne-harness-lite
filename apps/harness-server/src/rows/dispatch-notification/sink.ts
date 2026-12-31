import {
  cameIn,
  type CameIn,
  type Dispatch,
  type DispatchFailure,
  type LandedPart,
  type Landing,
  type ReportsAnswer,
} from '@omne-harness/dispatch-contract'
import type { DispatchReports } from '@omne-harness/dispatch'
import type { NotificationSending } from '@omne-harness/notification-contract'
import type { ConversationOf } from '../notification/conversation.ts'
import { sendAsSource, type SourceEvent } from '../notification/source-send.ts'
import { DISPATCH_REPORTS } from './sources.ts'

const CAUSE: Readonly<Record<DispatchFailure['cause'], string>> = {
  'session-not-created': '被派出的会话没有建起来。',
  'copies-not-laid': '它自己的那份副本没有建起来。',
  'run-failed': '被派出的会话运行失败了。',
  'run-cancelled': '被派出的会话的运行被取消了。',
  'report-unfit': '被派出的会话没交报告，最后一条回复不合派发时声明的报告形状。',
}

const DELIVERED: Readonly<Record<CameIn, string>> = {
  all: '交付了',
  some: '只写进去一部分',
  none: '停下了，没合进去',
  unknown: '合进去没有还不知道',
}

const checkedText = ({ checked }: LandedPart): string => {
  if (checked === null) return ''
  if (checked.kind === 'passed') return `，检查过了（${checked.command}）`
  return checked.kind === 'no-check' ? '，项目没写检查' : `，没验过：${checked.reason}`
}

function changesOf(landing: Landing): string {
  if (landing.kind === 'no-changes') return '没有改动文件。'
  const parts = landing.parts.map(part => {
    const left =
      part.left === null
        ? '，副本读不了，还剩几个不知道'
        : part.left.count === 0
          ? ''
          : `，还有 ${String(part.left.count)} 个只在副本里`
    return `${part.source}：合进来 ${String(part.landed.count)} 个文件${checkedText(part)}${left}。`
  })
  const why = landing.reason === null ? [] : [`卡在：${landing.reason}`]
  return [...why, ...parts].join('\n')
}

const bodyOf = (failure: DispatchFailure) =>
  failure.detail === '' ? CAUSE[failure.cause] : `${CAUSE[failure.cause]}\n${failure.detail}`

const deliveredOf = (landing: Landing | null, report: string) => ({
  type: 'delivered',
  title: landing === null ? DELIVERED.all : DELIVERED[cameIn(landing)],
  body: landing === null ? report : `${changesOf(landing)}\n\n${report}`,
})

const withChanges = ({ landing }: Dispatch, body: string): string =>
  landing === null ? body : `${body}\n${changesOf(landing)}`

/** The event of a dispatch that reported or failed, as one send of its own source. Null for any other dispatch. */
export function dispatchEvent(dispatch: Dispatch, place: string | null = null): SourceEvent | null {
  const ended =
    dispatch.state === 'reported' && dispatch.report !== null
      ? deliveredOf(dispatch.landing, dispatch.report.text)
      : dispatch.state === 'failed' && dispatch.failure !== null
        ? { type: 'failed', title: '失败了', body: withChanges(dispatch, bodyOf(dispatch.failure)) }
        : null
  if (ended === null) return null
  const type = dispatch.isInnerStep ? `step-${ended.type}` : ended.type
  return {
    tenant: dispatch.tenant,
    source: DISPATCH_REPORTS.name,
    eventId: `${dispatch.id}:${type}`,
    type,
    subject: dispatch.agent,
    place,
    at: dispatch.changedAt,
    title: `${dispatch.name ?? dispatch.agent} ${ended.title}`,
    body: ended.body,
    locator: { kind: 'session', ref: dispatch.session },
    named: [],
  }
}

/** Tells the events of dispatch through Notification as it is there now. */
export function createDispatchReportsSink(
  sending: () => NotificationSending | undefined,
  conversation: ConversationOf,
): DispatchReports {
  return {
    async told(dispatch): Promise<ReportsAnswer> {
      const place = await conversation(dispatch.tenant, dispatch.dispatcher)
      const event = dispatchEvent(dispatch, place)
      if (event === null) return { kind: 'refused', reason: 'not-an-event' }
      const answer = await sendAsSource(sending(), event)
      return answer.kind === 'taken' ? { kind: 'taken' } : answer
    },
  }
}
