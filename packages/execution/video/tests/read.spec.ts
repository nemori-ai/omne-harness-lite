// @module-tag slow
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { frameTimes, videoReader, type VideoAnswer } from '@omne-harness/video'

const require = createRequire(import.meta.url)
const FFMPEG: string = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path
const FFPROBE: string = (require('@ffprobe-installer/ffprobe') as { path: string }).path
const BUDGET = {
  maxConcurrent: 2,
  maxVideoBytes: 64 * 1024 * 1024,
  maxFrames: 64,
  maxFrameEdge: 1024,
  maxAudioSeconds: 60,
  timeoutMs: 30_000,
}
const reader = videoReader({ ffmpeg: FFMPEG, ffprobe: FFPROBE }, BUDGET)
const COLORS = ['red', 'green', 'blue', 'white'] as const
const RGB = { red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], white: [255, 255, 255] }

let dir = ''
let voiced: Uint8Array = new Uint8Array()
let silent: Uint8Array = new Uint8Array()

function make(name: string, sound: boolean): Uint8Array {
  const parts = COLORS.map(
    (color, index) => `color=${color}:s=320x240:r=10:d=1,format=yuv420p[c${index}]`,
  )
  const graph = `${parts.join(';')};[c0][c1][c2][c3]concat=n=4:v=1:a=0[v]`
  const out = join(dir, name)
  const audio = sound ? ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=4'] : []
  const map = sound ? ['-map', '1:a', '-c:a', 'aac', '-shortest'] : []
  const made = spawnSync(FFMPEG, [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'nullsrc',
    ...audio,
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    ...map,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    out,
  ])
  if (made.status !== 0) throw new Error(`could not make ${name}: ${String(made.stderr)}`)
  return new Uint8Array(readFileSync(out))
}

function value<T>(answer: VideoAnswer<T>): T {
  if (answer.kind !== 'ok') throw new Error(`refused: ${JSON.stringify(answer.refusal)}`)
  return answer.value
}

function jpegSize(bytes: Uint8Array): Readonly<{ width: number; height: number }> {
  for (let at = 2; at + 9 < bytes.length;) {
    const marker = bytes[at + 1] ?? 0
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (marker >= 0xc0 && marker <= 0xc2)
      return {
        height: ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0),
        width: ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0),
      }
    at += 2 + length
  }
  throw new Error('no frame header')
}

function colorOf(jpeg: Uint8Array): (typeof COLORS)[number] {
  const pixel = spawnSync(
    FFMPEG,
    [
      '-v',
      'error',
      '-f',
      'image2pipe',
      '-i',
      'pipe:0',
      '-vf',
      'scale=1:1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { input: jpeg },
  ).stdout
  const seen = [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0]
  const distance = (color: (typeof COLORS)[number]) =>
    RGB[color].reduce((sum, channel, index) => sum + Math.abs(channel - (seen[index] ?? 0)), 0)
  return COLORS.toSorted((left, right) => distance(left) - distance(right))[0] ?? 'red'
}

function wavOf(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const channels = view.getUint16(22, true)
  const rate = view.getUint32(24, true)
  let at = 12
  while (at + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(at, at + 4))
    const size = view.getUint32(at + 4, true)
    if (id === 'data') return { channels, rate, seconds: size / (rate * channels * 2) }
    at += 8 + size
  }
  throw new Error('no data chunk')
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'video-spec-')))
  voiced = make('voiced.mp4', true)
  silent = make('silent.mp4', false)
}, 60_000)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('metadata', () => {
  it('says how long, how large and how fast the video is, and whether it has sound', async () => {
    const with_ = value(await reader.metadata(voiced))
    expect(with_).toMatchObject({ width: 320, height: 240, sourceFps: 10, hasAudio: true })
    expect(with_.durationSeconds).toBeGreaterThan(3.9)
    expect(with_.durationSeconds).toBeLessThan(4.2)
    expect(value(await reader.metadata(silent)).hasAudio).toBe(false)
  })
})

describe('a read of one interval', () => {
  it('gives the frames of the interval at the times of the plan, of the size asked, showing that moment', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0, max: 3.5, noNaN: true }),
        fc.double({ min: 0.2, max: 2, noNaN: true }),
        fc.constantFrom(1, 2, 4),
        fc.constantFrom([160, 120], [64, 48]),
        async (start, length, fps, [width, height]) => {
          const read = value(
            await reader.read(voiced, {
              start,
              end: start + length,
              frames: { fps, size: { width: width ?? 1, height: height ?? 1 } },
              audio: false,
            }),
          )
          const end = Math.min(start + length, 4)
          expect(read.frames.map(frame => frame.timestampSeconds)).toEqual(
            frameTimes(start, end, fps),
          )
          expect(read.audio).toBeNull()
          for (const frame of read.frames) {
            expect(jpegSize(frame.jpeg)).toEqual({ width, height })
            const second = Math.floor(frame.timestampSeconds)
            const nearEdge =
              frame.timestampSeconds - second < 0.15 || second + 1 - frame.timestampSeconds < 0.15
            if (!nearEdge)
              expect(colorOf(frame.jpeg), String(frame.timestampSeconds)).toBe(COLORS[second])
          }
        },
      ),
      { numRuns: 12 },
    )
  }, 240_000)

  it('crops in source pixels before it scales', async () => {
    const read = value(
      await reader.read(voiced, {
        start: 2.5,
        end: 2.6,
        frames: {
          fps: 1,
          crop: { x: 0, y: 0, width: 160, height: 120 },
          size: { width: 80, height: 60 },
        },
        audio: false,
      }),
    )
    expect(read.frames).toHaveLength(1)
    expect(jpegSize(read.frames[0]?.jpeg ?? new Uint8Array())).toEqual({ width: 80, height: 60 })
    expect(colorOf(read.frames[0]?.jpeg ?? new Uint8Array())).toBe('blue')
  })

  it('cuts the end at the length of the video', async () => {
    const read = value(
      await reader.read(voiced, { start: 3.5, end: 10, frames: { fps: 2 }, audio: false }),
    )
    expect(read.frames.map(frame => frame.timestampSeconds)).toEqual([3.5])
    expect(jpegSize(read.frames[0]?.jpeg ?? new Uint8Array())).toEqual({ width: 320, height: 240 })
  })

  it('gives the sound from the start of the interval as 16 kHz mono WAV, and none for a silent video', async () => {
    const read = value(await reader.read(voiced, { start: 1, end: 3, frames: null, audio: true }))
    expect(read.frames).toEqual([])
    expect(read.audio?.startSeconds).toBe(1)
    const wav = wavOf(read.audio?.wav ?? new Uint8Array())
    expect(wav).toMatchObject({ channels: 1, rate: 16000 })
    expect(wav.seconds).toBeGreaterThan(1.95)
    expect(wav.seconds).toBeLessThan(2.05)
    const quiet = value(
      await reader.read(silent, { start: 1, end: 3, frames: { fps: 1 }, audio: true }),
    )
    expect(quiet.audio).toBeNull()
    expect(quiet.frames).toHaveLength(2)
  })
})

describe('what a read refuses', () => {
  it.each([
    [
      'an interval past the end',
      { start: 5, end: 6, frames: { fps: 1 }, audio: false },
      { kind: 'outside' },
    ],
    [
      'an empty interval',
      { start: 2, end: 2, frames: { fps: 1 }, audio: false },
      { kind: 'invalid' },
    ],
    ['no frame rate', { start: 0, end: 1, frames: { fps: 0 }, audio: false }, { kind: 'invalid' }],
    [
      'neither frames nor sound',
      { start: 0, end: 1, frames: null, audio: false },
      { kind: 'invalid' },
    ],
    [
      'a crop outside the frame',
      {
        start: 0,
        end: 1,
        frames: { fps: 1, crop: { x: 300, y: 0, width: 40, height: 10 } },
        audio: false,
      },
      { kind: 'invalid' },
    ],
    [
      'more frames than the budget',
      { start: 0, end: 4, frames: { fps: 24 }, audio: false },
      { kind: 'too-large' },
    ],
    [
      'a frame edge over the budget',
      { start: 0, end: 1, frames: { fps: 1, size: { width: 2048, height: 10 } }, audio: false },
      { kind: 'too-large' },
    ],
  ] as const)('%s', async (_name, request, refusal) => {
    const answer = await reader.read(voiced, request)
    expect(answer).toMatchObject({ kind: 'refused', refusal })
  })

  it('a video over the byte budget, bytes that are no video, and a read cancelled before it starts', async () => {
    const small = videoReader(
      { ffmpeg: FFMPEG, ffprobe: FFPROBE },
      { ...BUDGET, maxVideoBytes: 10 },
    )
    expect(await small.metadata(voiced)).toMatchObject({ refusal: { kind: 'too-large' } })
    expect(await reader.metadata(new Uint8Array([1, 2, 3, 4]))).toMatchObject({
      refusal: { kind: 'unreadable' },
    })
    const stopped = AbortSignal.abort()
    expect(await reader.metadata(voiced, stopped)).toMatchObject({ refusal: { kind: 'cancelled' } })
  })
})

// maxConcurrent is a held limit: a read takes a place before it spools the video and gives it back when its work ends.
describe('the places of concurrent reads', () => {
  // An ffprobe that writes when it starts and ends, and takes a moment, so that overlapping runs show in the log.
  function logged(name: string) {
    const log = join(dir, `${name}.log`)
    const probe = join(dir, `${name}-ffprobe.sh`)
    writeFileSync(log, '')
    writeFileSync(
      probe,
      `#!/bin/sh\necho start >> "${log}"\nsleep 0.3\n"${FFPROBE}" "$@"\ncode=$?\necho end >> "${log}"\nexit $code\n`,
    )
    chmodSync(probe, 0o755)
    const lines = () => readFileSync(log, 'utf8').split('\n').filter(Boolean)
    return { probe, lines }
  }
  const most = (lines: readonly string[]) => {
    let open = 0
    let peak = 0
    for (const line of lines) {
      open += line === 'start' ? 1 : -1
      peak = Math.max(peak, open)
    }
    return peak
  }

  it.each([1, 2])(
    'runs no more reads at once than %i, and a read that ends gives its place to one that waits',
    async limit => {
      const { probe, lines } = logged(`fill-${String(limit)}`)
      const few = videoReader(
        { ffmpeg: FFMPEG, ffprobe: probe },
        { ...BUDGET, maxConcurrent: limit },
      )
      const answers = await Promise.all(Array.from({ length: 5 }, () => few.metadata(voiced)))
      expect(answers.map(answer => answer.kind)).toEqual(Array.from({ length: 5 }, () => 'ok'))
      expect(lines().filter(line => line === 'start')).toHaveLength(5)
      expect(most(lines())).toBe(limit)
      // A read that fails gives its place back too: the next ones still run.
      const broken = await Promise.all([
        few.metadata(new Uint8Array([1, 2, 3, 4])),
        few.metadata(voiced),
        few.metadata(voiced),
      ])
      expect(broken.map(answer => answer.kind)).toEqual(['refused', 'ok', 'ok'])
    },
    60_000,
  )

  it('a read cancelled while it waits for a place answers cancelled at once, starts nothing, and leaves the place to the next', async () => {
    const { probe, lines } = logged('cancel')
    const one = videoReader({ ffmpeg: FFMPEG, ffprobe: probe }, { ...BUDGET, maxConcurrent: 1 })
    const order: string[] = []
    const first = one.metadata(voiced).then(answer => {
      order.push('first')
      return answer
    })
    const stop = new AbortController()
    const waiting = one.metadata(voiced, stop.signal).then(answer => {
      order.push('cancelled')
      return answer
    })
    const third = one.metadata(voiced)
    stop.abort()
    expect(await waiting).toMatchObject({ refusal: { kind: 'cancelled' } })
    expect((await first).kind).toBe('ok')
    expect((await third).kind).toBe('ok')
    // It did not wait for the read ahead of it, and it never ran: two reads started, one after the other.
    expect(order).toEqual(['cancelled', 'first'])
    expect(lines().filter(line => line === 'start')).toHaveLength(2)
    expect(most(lines())).toBe(1)
  }, 60_000)
})
