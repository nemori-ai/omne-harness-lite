import { expect, it } from 'vitest'

it('exports the values, the table of transitions, the pure decisions and the request schemas', async () => {
  const root = (await import('@omne-harness/dispatch-contract')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DISPATCH_MODES',
    'DISPATCH_STATES',
    'OPEN_STATES',
    'TEXT_CEILING',
    'decideAccept',
    'decideMessage',
    'deliveryDue',
    'deliverySchema',
    'dispatchIdSchema',
    'dispatchLoopSchema',
    'dispatchRequestSchema',
    'dispatchSchema',
    'failureSchema',
    'instantSchema',
    'isOpen',
    'loopNameSchema',
    'messageRequestSchema',
    'modeSchema',
    'noticeDue',
    'noticeSchema',
    'reportSchema',
    'reportTextSchema',
    'sessionRefSchema',
    'settleNotice',
    'settleSecondPlace',
    'settleWait',
    'stateSchema',
    'stopSchema',
    'tenantIdSchema',
    'transition',
  ])
})
