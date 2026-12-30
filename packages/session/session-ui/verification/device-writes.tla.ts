/** What a person wrote is on this device once it is quiet, whatever order the writes are taken, refused and written over in. */
import { DeviceWrites, type DeviceDrafts } from '../src/model/device-writes.ts'

const KEYS = ['a', 'b'] as const
type Key = (typeof KEYS)[number]
const PUTS = 4

let puts = 0
let wanted: Record<Key, number> = { a: 0, b: 0 }
let disk: Record<Key, number> = { a: 0, b: 0 }
let underWay: readonly (readonly [Key, number])[] | null = null
let answer: ((isTaken: boolean) => void) | null = null
let overlapped = false
let isRefusedSince = false

const device: DeviceDrafts = {
  read: async () => undefined,
  identities: async () => [],
  writeAll: (entries, gone) => {
    if (underWay !== null) overlapped = true
    underWay = [
      ...entries.map(([key, value]) => [key as Key, value as number] as const),
      ...gone.map(key => [key as Key, 0] as const),
    ]
    return new Promise<void>((resolve, reject) => {
      answer = isTaken => (isTaken ? resolve() : reject(new Error('refused')))
    })
  },
}
let timer: (() => void) | null = null
Object.assign(globalThis, {
  setTimeout: (run: () => void) => ((timer = run), 1),
  clearTimeout: () => (timer = null),
})
const writes = new DeviceWrites(device, () => undefined, 1_000_000)

export const put = (key: 0 | 1, isGone: boolean) => {
  if (puts >= PUTS) return
  puts += 1
  isRefusedSince = false
  const value = isGone ? 0 : puts
  wanted = { ...wanted, [KEYS[key]]: value }
  writes.put(KEYS[key], isGone ? null : value)
}
const settle = (isTaken: boolean) => {
  const [settling, batch] = [answer, underWay]
  if (settling === null || batch === null) return
  if (isTaken) for (const [key, value] of batch) disk = { ...disk, [key]: value }
  isRefusedSince ||= !isTaken
  underWay = null
  answer = null
  settling(isTaken)
}
export const late = () => {
  timer?.()
}
export const taken = () => settle(true)
export const refused = () => settle(false)

const isOnDisk = () => KEYS.every(key => disk[key] === wanted[key])

export const invOneAtATime = () => !overlapped
/** What was refused goes along with whatever is written next. */
export const invNothingIsLost = () => underWay !== null || isRefusedSince || isOnDisk()
export const invSaidKeptIsKept = () =>
  underWay !== null ||
  !writes.isKept ||
  KEYS.every(key => wanted[key] === 0 || disk[key] === wanted[key])
