import { staysQuiet, type FoundQuiet } from '../src/quiet.ts'

/** One tenant, two scans that may overlap and two writes: what a scan reads may be old by the time it is written down. */
type Pass = { at: 'idle' | 'began' | 'read'; seen: number; owed: boolean }
const idle: Pass = { at: 'idle', seen: 0, owed: false }

let changes = 0
let owed = false
let found: FoundQuiet = undefined
let writes: ('todo' | 'began' | 'stood' | 'done')[] = ['todo', 'todo']
let passes: Pass[] = [idle, idle]
let settles = 0

const put = (index: 0 | 1, next: Pass) => {
  passes = passes.map((each, at) => (at === index ? next : each))
}
const moved = (index: 0 | 1, next: 'began' | 'stood' | 'done') => {
  writes = writes.map((each, at) => (at === index ? next : each))
}

export const doWriteBegins = (index: 0 | 1) => {
  if (writes[index] !== 'todo') return
  changes += 1
  moved(index, 'began')
}
export const doWriteStands = (index: 0 | 1) => {
  if (writes[index] !== 'began') return
  owed = true
  moved(index, 'stood')
}
export const doWriteEnds = (index: 0 | 1) => {
  if (writes[index] !== 'stood') return
  changes += 1
  moved(index, 'done')
}
export const doScanBegins = (index: 0 | 1) => {
  if (passes[index]!.at !== 'idle' || staysQuiet(found, changes)) return
  put(index, { at: 'began', seen: changes, owed: false })
}
export const doScanReads = (index: 0 | 1) => {
  if (passes[index]!.at === 'began') put(index, { ...passes[index]!, at: 'read', owed })
}
export const doScanEnds = (index: 0 | 1) => {
  const pass = passes[index]!
  if (pass.at !== 'read') return
  if (!pass.owed) found = pass.seen
  put(index, idle)
}
/** What is owed gets through at last; until then it stays owed, and nothing counts that as a change. */
export const doOwedIsSettled = () => {
  if (!owed || settles === 2) return
  owed = false
  settles += 1
}

const writing = () => writes.some(each => each === 'began' || each === 'stood')
/** Passed over for good, with a reminder still owed: nobody would send it. */
export const invNobodyOwedIsPassedOver = () => !(owed && !writing() && staysQuiet(found, changes))
