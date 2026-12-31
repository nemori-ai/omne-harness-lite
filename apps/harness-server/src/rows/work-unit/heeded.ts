/** Whose commits tell of a change to each thing that is watched for a tenant: the participant that keeps it, and those
 *  that keep what it is read together with. A step of a session commits none of them. */
const CANVASES = ['canvas.persistence']
const DRBS = ['drb.persistence']
const MEDIA = ['media.index']
const NOTIFICATIONS = ['notification.persistence']
const JOBS = ['schedule.management.persistence']
const SESSIONS = ['session.directory']
const SETTINGS = ['settings.persistence', 'settings.targets', 'harness.secret-revision']
const ENDPOINTS = ['mcp.store', 'assets.settings', 'plugin.store', ...SETTINGS]
const ENDPOINT_EVENTS = [...ENDPOINTS, ...NOTIFICATIONS]

export const HEEDED = {
  CANVASES,
  DRBS,
  ENDPOINTS,
  ENDPOINT_EVENTS,
  JOBS,
  MEDIA,
  NOTIFICATIONS,
  SESSIONS,
} as const satisfies Readonly<Record<string, readonly string[]>>
