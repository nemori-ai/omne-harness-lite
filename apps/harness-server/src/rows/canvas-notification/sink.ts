import type {
  CanvasPileChanges,
  PileEvent,
  PileHappening,
  TenantId,
} from '@omne-harness/canvas-contract'
import type { NotificationSending } from '@omne-harness/notification-contract'
import { sendAsSource, type SourceEvent } from '../notification/source-send.ts'
import { CANVAS_PILES } from './sources.ts'

const DID: Readonly<Record<PileHappening, string>> = {
  piled: '叠起来了',
  entered: '摆进了东西',
  left: '拿出了东西',
  renamed: '改了名字',
  moved: '挪了位置',
  scattered: '散开了',
}

const whoOf = (by: PileEvent['by']) => (by.kind === 'agent' ? 'agent' : '人')

/** One pile event as an event of `canvas.piles`. Its identity is the canvas, the revision and the pile: told again, it is recalled. */
export function pileSourceEvent(tenant: TenantId, event: PileEvent): SourceEvent {
  return {
    tenant,
    source: CANVAS_PILES.name,
    eventId: `${event.canvas}:${event.revision}:${event.pile}`,
    type: 'changed',
    subject: event.pile,
    at: event.when,
    title: `${event.name ?? '一叠'} 变了`,
    body: `${whoOf(event.by)} ${DID[event.what]}`,
    locator: { kind: 'canvas-pile', ref: event.pile },
    named: [],
  }
}

/** The canvas's pile events told through Notification, as the system under the canvas's own source, by the process that holds the tenant. */
export function createCanvasPileSink(
  sending: () => NotificationSending | undefined,
  owns: (tenant: TenantId) => Promise<boolean> = async () => true,
): CanvasPileChanges {
  return {
    async told(tenant, event) {
      if (!(await owns(tenant))) return { kind: 'unavailable' }
      const answer = await sendAsSource(sending(), pileSourceEvent(tenant, event))
      return answer.kind === 'taken' ? { kind: 'taken' } : answer
    },
  }
}
