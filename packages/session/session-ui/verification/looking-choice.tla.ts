/** Whether what is on show goes along is as the account has it, and nothing says it is set that is not known to be. */
import {
  LookingChoice,
  type AccountPreferences,
} from '../src/model/looking-choice.ts'

const SETS = 2
const ANSWERS = 6
type How = 'written' | 'lost-after' | 'lost-before' | 'failed'
const valueOf = (on: boolean) => JSON.stringify({ format: 'omne/looking-at@1', on })

let account = true
let revision = 0
let sets = 0
let answers = 0
let elsewhere = false
let reading: ((isRead: boolean) => void) | null = null
let writing: ((how: How) => void) | null = null
let timer: (() => void) | null = null

const setTimer = (run: () => void) => {
  timer = run
  return 1
}
const clearTimer = () => {
  timer = null
}
Object.assign(globalThis, { setTimeout: setTimer, clearTimeout: clearTimer })

const keeper: AccountPreferences = {
  read: () =>
    new Promise(resolve => {
      reading = isRead =>
        resolve(
          isRead
            ? { kind: 'read', value: valueOf(account), revision: String(revision) }
            : { kind: 'failed', why: 'away' },
        )
    }),
  write: (_name, value, expected) =>
    new Promise(resolve => {
      writing = how => {
        const isStale = expected !== String(revision)
        if (!isStale && (how === 'written' || how === 'lost-after')) {
          account = value === valueOf(true)
          revision += 1
        }
        if (how === 'failed') resolve({ kind: 'failed', why: 'away' })
        else if (how !== 'written') resolve({ kind: 'unknown' })
        else if (isStale) resolve({ kind: 'conflict', revision: String(revision) })
        else resolve({ kind: 'written', revision: String(revision) })
      }
    }),
}
const choice = new LookingChoice()
choice.follow(keeper)

export const set = (on: boolean) => {
  if (sets >= SETS) return
  sets += 1
  void choice.set(on)
}
export const refresh = () => choice.refresh()
export const anotherDevice = () => {
  if (elsewhere) return
  elsewhere = true
  account = !account
  revision += 1
}
export const readAnswered = (isRead: boolean) => {
  const settle = reading
  if (settle === null || answers >= ANSWERS) return
  answers += 1
  reading = null
  settle(isRead)
}
export const writeAnswered = (how: How) => {
  const settle = writing
  if (settle === null || answers >= ANSWERS) return
  answers += 1
  writing = null
  settle(how)
}
export const again = () => {
  if (timer === null) return
  const run = timer
  timer = null
  run()
}

const isQuiet = () => reading === null && writing === null && timer === null

export const invAsTheAccountHasIt = () =>
  !isQuiet() || elsewhere || choice.read().wanted === account
export const invNotKnownIsNotSaid = () => {
  const { wanted, isSaving, failure } = choice.read()
  return wanted !== null || !isSaving || failure === null
}
export const invShownIsWhatGoesAlong = () => {
  const { wanted, shown } = choice.read()
  return wanted === null || wanted === shown
}
