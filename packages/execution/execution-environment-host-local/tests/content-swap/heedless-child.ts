/** Another program: writes into the file that is there, whatever it holds, until its input is closed.
 *  It sets the same time each time, as unpacking and syncing programs do. */
import { closeSync, fstatSync, futimesSync, openSync, readSync, statSync, writeSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { contentOfLength, fileId, type Told } from './contention.ts'

const [, , path = ''] = process.argv
const LONG_AGO = 1_000
/** So that a change is made between two writes at times: a Mac takes longer to put one on the disk for good. */
const REST_MS = process.platform === 'darwin' ? 500 : 60
let isOver = false
process.stdin.on('end', () => (isOver = true)).resume()

for (let round = 0; !isOver; round++) {
  const file = openSync(path, 'r+')
  const wrote = contentOfLength(`heedless-${round}`)
  const seen = Buffer.alloc(wrote.length)
  readSync(file, seen, 0, seen.length, 0)
  writeSync(file, wrote, 0)
  futimesSync(file, LONG_AGO, LONG_AGO)
  // Still at the path after the write, so it was there when it was written: not a late write into a replaced file.
  const atNs = Number(process.hrtime.bigint())
  const into = fileId(fstatSync(file, { bigint: true }))
  const isInPlace = fileId(statSync(path, { bigint: true })) === into
  closeSync(file)
  const over = seen.toString()
  const told: Told = isInPlace
    ? { kind: 'heedless', wrote, over }
    : { kind: 'late', wrote, over, into, atNs }
  process.stdout.write(`${JSON.stringify(told)}\n`)
  await delay(Math.random() * REST_MS)
}
