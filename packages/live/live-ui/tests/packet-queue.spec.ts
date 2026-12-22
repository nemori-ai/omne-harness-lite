import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  KEPT_PACKETS,
  PACKET_SAMPLES,
  PACKETS_AT_ONCE,
  PacketQueue,
  type Timed,
} from '../src/model/packet-queue.ts'

const packet = (id: number): ArrayBuffer => new Uint32Array([id]).buffer
const idOf = (data: ArrayBuffer): number => new Uint32Array(data)[0]!

/** A voice of one packet a frame: each is kept as it is made, and the frame of the same moment carries the same sound. */
function speak(held: number, after: number, from: number) {
  const queue = new PacketQueue()
  const tick = (n: number): readonly Timed[] => {
    queue.keep(packet(n))
    return queue.next({ data: packet(n), at: (from + n * PACKET_SAMPLES) >>> 0 })
  }
  const early = Array.from({ length: held }, (_, n) => tick(n)).flat()
  queue.release()
  const out = Array.from({ length: after }, (_, n) => tick(held + n))
  return { queue, early, out }
}

/** Frames it takes until nothing waits: each sends up to so many and one more comes meanwhile. */
const framesFor = (kept: number): number => Math.ceil((kept + 1) / (PACKETS_AT_ONCE - 1)) + 1

describe('the packets of a voice on their way out', () => {
  it('sends nothing before the release, then every sound once, in order, 20 ms apart, never more than so many at once', () => {
    fc.assert(
      fc.property(fc.nat(KEPT_PACKETS - 1), fc.nat(20), fc.nat(0xffff_ffff), (held, more, from) => {
        const after = framesFor(held) + more
        const { queue, early, out } = speak(held, after, from)
        expect(early).toEqual([])
        expect(Math.max(...out.map(each => each.length))).toBeLessThanOrEqual(PACKETS_AT_ONCE)
        const sent = out.flat()
        expect(sent.map(each => idOf(each.data))).toEqual(
          Array.from({ length: held + after }, (_, id) => id),
        )
        sent.slice(1).forEach((each, n) => {
          expect((each.at - sent[n]!.at) >>> 0).toBe(PACKET_SAMPLES)
        })
        expect(sent[0]!.at).toBe((from + held * PACKET_SAMPLES) >>> 0)
        expect(queue.through()).toBe(true)
      }),
    )
  })

  it('is through once nothing waits, and not while something does', () => {
    const { queue, out } = speak(PACKETS_AT_ONCE * 2, 1, 0)
    expect([out[0]!.length, queue.through()]).toEqual([PACKETS_AT_ONCE, false])
  })

  it('keeps a pause of the connection a pause once it is through, released again or not', () => {
    const { queue, out } = speak(30, 4, 0)
    expect(queue.through()).toBe(true)
    const last = out.flat().at(-1)!.at
    queue.release()
    const [later] = queue.next({ data: packet(99), at: (33 + 5) * PACKET_SAMPLES })
    expect(later!.at - last).toBe(5 * PACKET_SAMPLES)
  })

  it('holds the last half minute and no more', () => {
    const queue = new PacketQueue()
    for (let id = 0; id < KEPT_PACKETS + 3; id += 1) queue.keep(packet(id))
    queue.release()
    const sent: number[] = []
    for (let n = 0; !queue.through(); n += 1)
      sent.push(...queue.next({ data: packet(0), at: n }).map(each => idOf(each.data)))
    expect([sent.length, sent[0]]).toEqual([KEPT_PACKETS, 3])
  })

  it('keeps nothing more once the voice goes straight through', () => {
    const queue = new PacketQueue()
    queue.release()
    expect(queue.through()).toBe(false)
    expect(queue.next({ data: packet(1), at: 5 }).map(each => each.at)).toEqual([5])
    expect(queue.through()).toBe(true)
    queue.keep(packet(9))
    queue.release()
    expect(queue.next({ data: packet(2), at: 965 }).map(each => idOf(each.data))).toEqual([2])
  })
})
