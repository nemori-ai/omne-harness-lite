import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { KEPT_PACKETS, PACKET_SAMPLES, PacketQueue, type Timed } from '../src/model/packet-queue.ts'

const packet = (id: number): ArrayBuffer => new Uint32Array([id]).buffer
const idOf = (data: ArrayBuffer): number => new Uint32Array(data)[0]!

/** Keeps `kept` packets, holds `held` frames back, releases, then lets `after` frames through. */
function run(kept: number, held: number, after: number, from: number) {
  const queue = new PacketQueue()
  for (let id = 0; id < kept; id += 1) queue.keep(packet(id))
  const frame = (n: number): Timed => ({
    data: packet(100_000 + n),
    at: (from + n * PACKET_SAMPLES) >>> 0,
  })
  const early = Array.from({ length: held }, (_, n) => queue.next(frame(n))).flat()
  queue.release()
  const out = Array.from({ length: after }, (_, n) => queue.next(frame(held + n))).flat()
  return { early, out }
}

describe('the packets of a voice on their way out', () => {
  it('sends nothing before the release, then every kept packet in order and every later frame behind them, 20 ms apart', () => {
    fc.assert(
      fc.property(
        fc.nat(300),
        fc.nat(5),
        fc.integer({ min: 1, max: 20 }),
        fc.nat(0xffff_ffff),
        (kept, held, after, from) => {
          const { early, out } = run(kept, held, after, from)
          expect(early).toEqual([])
          const replaced = kept > 0 ? 1 : 0
          expect(out.map(each => idOf(each.data))).toEqual([
            ...Array.from({ length: kept }, (_, id) => id),
            ...Array.from({ length: after - replaced }, (_, n) => 100_000 + held + replaced + n),
          ])
          out.slice(1).forEach((each, n) => {
            expect((each.at - out[n]!.at) >>> 0).toBe(PACKET_SAMPLES)
          })
        },
      ),
    )
  })

  it('holds the last half minute and no more', () => {
    const queue = new PacketQueue()
    for (let id = 0; id < KEPT_PACKETS + 3; id += 1) queue.keep(packet(id))
    queue.release()
    const out = queue.next({ data: packet(0), at: 0 })
    expect(out).toHaveLength(KEPT_PACKETS)
    expect(idOf(out[0]!.data)).toBe(3)
  })

  it('keeps nothing more once the voice goes straight through', () => {
    const queue = new PacketQueue()
    queue.release()
    expect(queue.through()).toBe(false)
    queue.next({ data: packet(1), at: 5 })
    expect(queue.through()).toBe(true)
    queue.keep(packet(9))
    queue.release()
    expect(queue.next({ data: packet(2), at: 965 }).map(each => idOf(each.data))).toEqual([2])
  })
})
