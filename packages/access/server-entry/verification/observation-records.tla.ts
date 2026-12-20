import { createObservationRecords, type ObservationClaim } from '../src/observation-hub/records.ts'

type Key = 'k1' | 'k2'
type Login = 'u1' | 'u2'

const PER_LOGIN = 1
const PER_INSTANCE = 2

const records = createObservationRecords<string>({
  limits: { perLogin: PER_LOGIN, perInstance: PER_INSTANCE, cancelRetentionMs: 0 },
  loginCheckIntervalMs: 1000,
  clock: { schedule: (_ms: number, _run: () => void) => () => {} },
})

const liveByLogin: Record<Login, number> = { u1: 0, u2: 0 }
let liveTotal = 0
const claims = new Map<string, ObservationClaim<string>>()
let seq = 0

export const claim = (key: Key, login: Login) => {
  if (seq >= 5) return
  const id = `${key}:${login}:${seq}`
  let ended = false
  const got = records.claim({
    key,
    unit: 'unit1',
    loginKey: login,
    endFrame: r => r,
    onEnded: () => {
      if (ended) return
      ended = true
      liveByLogin[login] -= 1
      liveTotal -= 1
      claims.delete(id)
    },
  })
  if (got === undefined) return
  seq += 1
  liveByLogin[login] += 1
  liveTotal += 1
  claims.set(id, got)
}

export const cancel = (key: Key) => records.cancel(key, 'observer-cancelled')
export const endLogin = (login: Login) => records.endLogin(login, 'denied')
export const endUnit = () => records.endUnit('unit1', 'unavailable')

export const invPerLoginWithinLimit = () =>
  liveByLogin.u1 <= PER_LOGIN && liveByLogin.u2 <= PER_LOGIN
export const invPerInstanceWithinLimit = () => liveTotal <= PER_INSTANCE
export const invNonNegativeCounts = () =>
  liveByLogin.u1 >= 0 && liveByLogin.u2 >= 0 && liveTotal >= 0
