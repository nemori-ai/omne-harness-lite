import type { Dispatch, DispatchFailure, ReportsAnswer } from '@omne-harness/dispatch-contract'
import type { DispatchReports } from '@omne-harness/dispatch'
import type { NotificationSending } from '@omne-harness/notification-contract'
import { sendAsSource, type SourceEvent } from '../notification/source-send.ts'
import { DISPATCH_REPORTS } from './sources.ts'

const CAUSE: Readonly<Record<DispatchFailure['cause'], string>> = {
  'session-not-created': '被派出的会话没有建起来。',
  'run-failed': '被派出的会话运行失败了。',
  'run-cancelled': '被派出的会话的运行被取消了。',
  'report-unfit': '被派出的会话没交报告，最后一条回复不合派发时声明的报告形状。',
}

const bodyOf = (failure: DispatchFailure) =>
  failure.detail === '' ? CAUSE[failure.cause] : `${CAUSE[failure.cause]}\n${failure.detail}`

/** The event of a dispatch that reported or failed, as one send of its own source. Null for any other dispatch. */
export function dispatchEvent(dispatch: Dispatch): SourceEvent | null {
  const ended =
    dispatch.state === 'reported' && dispatch.report !== null
      ? { type: 'delivered', title: '交付了', body: dispatch.report.text }
      : dispatch.state === 'failed' && dispatch.failure !== null
        ? { type: 'failed', title: '失败了', body: bodyOf(dispatch.failure) }
        : null
  if (ended === null) return null
  return {
    tenant: dispatch.tenant,
    source: DISPATCH_REPORTS.name,
    eventId: `${dispatch.id}:${ended.type}`,
    type: ended.type,
    subject: dispatch.agent,
    at: dispatch.changedAt,
    title: `${dispatch.agent} ${ended.title}`,
    body: ended.body,
    locator: { kind: 'session', ref: dispatch.session },
    named: [],
  }
}

/** Tells the events of dispatch through Notification as it is there now. */
export function createDispatchReportsSink(
  sending: () => NotificationSending | undefined,
): DispatchReports {
  return {
    async told(dispatch): Promise<ReportsAnswer> {
      const event = dispatchEvent(dispatch)
      if (event === null) return { kind: 'refused', reason: 'not-an-event' }
      const answer = await sendAsSource(sending(), event)
      return answer.kind === 'taken' ? { kind: 'taken' } : answer
    },
  }
}
