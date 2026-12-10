import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { noisePng } from '../src/driver/png.ts'

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

/** The chunks of a PNG file: the type and the data of each, in order. */
function chunksOf(file: Buffer): readonly Readonly<{ type: string; data: Buffer }>[] {
  const chunks: { type: string; data: Buffer }[] = []
  for (let at = SIGNATURE.length; at < file.length;) {
    const length = file.readUInt32BE(at)
    chunks.push({
      type: file.subarray(at + 4, at + 8).toString('latin1'),
      data: file.subarray(at + 8, at + 8 + length),
    })
    at += 12 + length
  }
  return chunks
}

describe('an image of noise', () => {
  it('is a PNG file of the square its header names, three bytes to a pixel and a filter byte to a row', () => {
    const file = noisePng(30_000, 1)
    expect([...file.subarray(0, 8)]).toEqual(SIGNATURE)
    const chunks = chunksOf(file)
    expect(chunks.map(chunk => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
    const header = chunks[0]!.data
    expect([header.readUInt32BE(0), header.readUInt32BE(4)]).toEqual([100, 100])
    expect([...header.subarray(8)]).toEqual([8, 2, 0, 0, 0])
    const rows = inflateSync(chunks[1]!.data)
    expect(rows.length).toBe(100 * 301)
    expect(Array.from({ length: 100 }, (_, row) => rows[row * 301])).toEqual(Array(100).fill(0))
  })

  it('is about as many bytes as asked for, since no deflate shortens noise', () => {
    for (const bytes of [3_000, 30_000, 120_000]) {
      const length = noisePng(bytes, 7).length
      expect(length).toBeGreaterThan(bytes * 0.97)
      expect(length).toBeLessThan(bytes * 1.03)
    }
  })

  it('is the same bytes for the same seed, and other bytes for another', () => {
    expect(noisePng(3_000, 4).equals(noisePng(3_000, 4))).toBe(true)
    expect(noisePng(3_000, 4).equals(noisePng(3_000, 5))).toBe(false)
    const pixels = inflateSync(chunksOf(noisePng(3_000, 4))[1]!.data)
    expect(new Set(pixels).size).toBeGreaterThan(200)
  })
})
