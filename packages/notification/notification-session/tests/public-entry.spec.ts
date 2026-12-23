import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/notification-session')

it('the public entry exports the source, the channel, the words of a unit and the depth of a turn', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEPTH_KINDS',
    'NOTIFICATION_INPUT_SOURCE',
    'SESSION_INPUT',
    'UNIT_ORIGIN_OWNER',
    'notificationInputSource',
    'sessionInputChannel',
    'unitInput',
    'unitInputOf',
    'unitOfRecord',
    'unitRecord',
    'unitText',
    'wakeDepthIn',
  ])
})
