/** What a person turned down stays turned down on their account, while another device writes there too and answers get lost. */
import { TurnedDown, type Offered } from '../src/model/turned-down.ts'
import type { AccountPreferences } from '../src/ports.ts'

const CHANGES = 2
const ANSWERS = 5
const OFFERS: readonly Offered[] = ['a', 'b'].map(path => ({
  at: { tenant: 't', workspace: 'w', instance: 'i' } as never,
  path,
  convention: 'c',
}))

let account: string | null = null
let revision = 0
let changes = 0
let answers = 0
let elsewhere = false
let wanted: readonly boolean[] = [false, false]
let reading: ((isRead: boolean) => void) | null = null
let writing: ((how: 'written' | 'lost-after' | 'lost-before' | 'failed') => void) | null = null
let timer: (() => void) | null = null

const keeper: AccountPreferences = {
  read: () =>
    new Promise(resolve => {
      reading = isRead =>
        resolve(
          isRead
            ? { kind: 'read', value: account, revision: String(revision) }
            : { kind: 'failed', why: 'away' },
        )
    }),
  write: (_name, value, expected) =>
    new Promise(resolve => {
      writing = how => {
        const isStale = expected !== String(revision)
        const isDone = !isStale && (how === 'written' || how === 'lost-after')
        if (isDone) {
          account = value
          revision += 1
        }
        if (how === 'failed') resolve({ kind: 'failed', why: 'away' })
        else if (how !== 'written') resolve({ kind: 'unknown' })
        else if (isStale) resolve({ kind: 'conflict', revision: String(revision) })
        else resolve({ kind: 'written', revision: String(revision) })
      }
    }),
}
const stop = () => {
  timer = null
}
const after = (_ms: number, run: () => void) => {
  timer = run
  return stop
}
const turnedDown = new TurnedDown(after)
turnedDown.follow(keeper)

const change = (which: 0 | 1, isDown: boolean) => {
  if (changes >= CHANGES || (!isDown && turnedDown.has(OFFERS[which]!) !== true)) return
  changes += 1
  wanted = wanted.map((each, at) => (at === which ? isDown : each))
  if (isDown) turnedDown.add(OFFERS[which]!)
  else turnedDown.takeBack(OFFERS[which]!)
}
export const add = (which: 0 | 1) => change(which, true)
export const takeBack = (which: 0 | 1) => change(which, false)
export const anotherDevice = () => {
  if (elsewhere) return
  elsewhere = true
  const rows = account === null ? [] : (JSON.parse(account) as { rows: readonly unknown[] }).rows
  account = JSON.stringify({
    format: 'omne/conventions-turned-down@1',
    rows: [...rows, ['w', 'i', 'z', 'c']],
  })
  revision += 1
}
export const readAnswered = (isRead: boolean) => {
  const settle = reading
  if (settle === null || answers >= ANSWERS) return
  answers += 1
  reading = null
  settle(isRead)
}
export const writeAnswered = (how: 'written' | 'lost-after' | 'lost-before' | 'failed') => {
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
const isKept = (path: string) => account !== null && account.includes(`"${path}"`)

export const invKeptOnceQuiet = () =>
  !isQuiet() || OFFERS.every(({ path }, at) => isKept(path) === wanted[at])
export const invAnotherDeviceIsNotUndone = () => !elsewhere || isKept('z')
export const invSeenAsChosen = () =>
  OFFERS.every(
    (offered, at) => turnedDown.has(offered) === null || turnedDown.has(offered) === wanted[at],
  )
