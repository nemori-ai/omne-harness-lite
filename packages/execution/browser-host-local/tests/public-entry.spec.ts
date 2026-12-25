import { expect, it } from 'vitest'

const hostProtocolEntry = await import('@omne-harness/browser-host-local/host-protocol')
const rootEntry = await import('@omne-harness/browser-host-local')

const PROTOCOL = [
  'HOST_DATA_SWITCH',
  'HOST_EXIT',
  'HOST_LIMITS',
  'HOST_PROTOCOL',
  'HOST_PROTOCOL_KEY',
  'eachMessage',
  'eachPicture',
  'readHostMessage',
  'readPageEvent',
]

it('the host protocol entry exports the messages between a backend and its host program', () => {
  const protocol = hostProtocolEntry as Record<string, unknown>
  expect(Object.keys(protocol).sort()).toEqual(PROTOCOL)
})

it('the root entry exports the host protocol, the platform table and the seat mark', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      ...PROTOCOL.filter(name => !name.startsWith('each')),
      'SEAT_MARK_FILE',
      'browserBackendFor',
      'browserDevice',
      'browserTabWhere',
      'createBrowserFacility',
      'browserPrerequisites',
      'diagnoseBrowser',
      'macosSeatProbe',
      'normalizeBrowserProxy',
      'personBrowser',
      'personalAnswer',
      'releaseBrowserScope',
      'seatMarkAt',
      'serverRun',
    ].sort(),
  )
})
