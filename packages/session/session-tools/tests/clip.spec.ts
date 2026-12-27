import { describe, expect, it } from 'vitest'
import { clipToFit } from '../src/clip.ts'

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength

describe('a value cut to fit (C9)', () => {
  it('is the value itself as long as it fits, to the byte', () => {
    const value = { text: 'a'.repeat(200), at: null }
    expect(clipToFit(value, bytes(value))).toBe(value)
    expect(clipToFit(value, bytes(value) - 1)).not.toEqual(value)
  })

  it('loses the middle of its long texts and nothing else, wherever they are', () => {
    const value = {
      kind: 'tool',
      blocks: [{ text: `<${'x'.repeat(900)}>` }, null, 7, true, 'short'],
      none: null,
    }
    const cut = clipToFit(value, 300) as typeof value
    expect(bytes(cut)).toBeLessThanOrEqual(300)
    const { text } = cut.blocks[0] as { text: string }
    expect(cut).toEqual({ ...value, blocks: [{ text }, null, 7, true, 'short'] })
    const [head, left, tail] = text.split('\n')
    expect(head).toMatch(/^<x+$/u)
    expect(tail).toMatch(/^x+>$/u)
    expect(left).toBe(`[… ${String(902 - head!.length - tail!.length)} characters left out …]`)
  })

  it('keeps as much as fits: one more character on each side would not', () => {
    const text = 'x'.repeat(5000)
    for (const maximum of [200, 201, 1024]) {
      const size = bytes(clipToFit(text, maximum))
      expect(size).toBeLessThanOrEqual(maximum)
      expect(size).toBeGreaterThan(maximum - 3)
    }
  })

  it('never splits a character of two units', () => {
    const cut = clipToFit('😀'.repeat(400), 300) as string
    expect(cut.replace(/😀/gu, '')).toMatch(/^\n\[… \d+ characters left out …\]\n$/u)
  })

  it('leaves a text alone that cutting would not make shorter', () => {
    const value = ['short', 'y'.repeat(2000), 'z'.repeat(28)]
    expect(clipToFit(value, 90)).toEqual(['short', expect.stringContaining('left out'), value[2]])
    const beside = ['m'.repeat(100), 'y'.repeat(2000)]
    expect(clipToFit(beside, 320)).toEqual([beside[0], expect.stringContaining('left out')])
  })

  it('may still not fit when it is not its texts that are long', () => {
    const value = Array.from({ length: 100 }, (_, at) => at)
    expect(clipToFit(value, 50)).toEqual(value)
  })
})
