import { pileEventSchema, tenantIdSchema } from '@omne-harness/canvas-contract'
import { describe, expect, it } from 'vitest'
import type { NotificationSending } from '@omne-harness/notification-contract'
import {
  createCanvasPileSink,
  pileSourceEvent,
} from '../../../src/rows/canvas-notification/sink.ts'

const TENANT = tenantIdSchema.parse('t-1')
const kept = (fields: object) =>
  pileEventSchema.parse({
    canvas: 'main',
    revision: 7,
    pile: 'p1',
    what: 'renamed',
    name: '下周',
    by: { kind: 'human' },
    when: '2026-11-24T06:00:00.000Z',
    ...fields,
  })

describe('a pile event as an event of canvas.piles', () => {
  it('is one send whose identity is the canvas, the revision and the pile', () => {
    expect(pileSourceEvent(TENANT, kept({}))).toEqual({
      tenant: 't-1',
      source: 'canvas.piles',
      eventId: 'main:7:p1',
      type: 'changed',
      subject: 'p1',
      at: '2026-11-24T06:00:00.000Z',
      title: '下周 变了',
      body: '人 改了名字',
      locator: { kind: 'canvas-pile', ref: 'p1' },
      named: [],
    })
  })

  it.each([
    ['piled', '叠起来了'],
    ['entered', '摆进了东西'],
    ['left', '拿出了东西'],
    ['renamed', '改了名字'],
    ['moved', '挪了位置'],
    ['scattered', '散开了'],
  ])('says %s as %s, of an unnamed pile, by a session', (what, did) => {
    const event = kept({ what, name: null, by: { kind: 'agent', session: 's-9' } })
    const { title, body } = pileSourceEvent(TENANT, event)
    expect({ title, body }).toEqual({ title: '一叠 变了', body: `agent ${did}` })
  })
})

describe('where the canvas tells that a pile changed', () => {
  const sendingOf = () => {
    const sent: unknown[] = []
    const sending = {
      send: async (_ctx: unknown, request: unknown) => {
        sent.push(request)
        return { kind: 'done', value: { kind: 'accepted' } }
      },
    } as unknown as NotificationSending
    return { sent, sending }
  }

  it('keeps the event in a process the tenant is not held by: nothing is sent and the canvas is told it is not taken', async () => {
    const { sent, sending } = sendingOf()
    const asked: string[] = []
    const sink = createCanvasPileSink(
      () => sending,
      async tenant => {
        asked.push(tenant)
        return false
      },
    )
    expect(await sink.told(TENANT, kept({}))).toEqual({ kind: 'unavailable' })
    expect(sent).toEqual([])
    expect(asked).toEqual(['t-1'])
  })

  it('sends it from the process that holds the tenant', async () => {
    const { sent, sending } = sendingOf()
    const sink = createCanvasPileSink(
      () => sending,
      async () => true,
    )
    expect(await sink.told(TENANT, kept({}))).toEqual({ kind: 'taken' })
    expect(sent).toHaveLength(1)
  })
})
