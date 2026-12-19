import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface VideoTools {
  readonly ffmpeg: string
  readonly ffprobe: string
}

export interface VideoBudget {
  readonly maxConcurrent: number
  readonly maxVideoBytes: number
  readonly maxFrames: number
  readonly maxFrameEdge: number
  readonly maxAudioSeconds: number
  readonly timeoutMs: number
}

export interface VideoMetadata {
  readonly durationSeconds: number
  readonly width: number
  readonly height: number
  readonly sourceFps: number
  readonly hasAudio: boolean
}

export interface Rectangle {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface FrameOptions {
  readonly fps: number
  readonly size?: Readonly<{ width: number; height: number }> | null
  readonly crop?: Rectangle | null
}

export interface ReadRequest {
  readonly start: number
  readonly end: number
  readonly frames: FrameOptions | null
  readonly audio: boolean
}

export interface VideoFrame {
  readonly timestampSeconds: number
  readonly jpeg: Uint8Array
}

export interface VideoRead {
  readonly frames: readonly VideoFrame[]
  readonly audio: Readonly<{ startSeconds: number; wav: Uint8Array }> | null
}

export type VideoRefusal =
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'outside'; durationSeconds: number }>
  | Readonly<{ kind: 'too-large'; reason: string }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'timeout' }>
  | Readonly<{ kind: 'cancelled' }>

export type VideoAnswer<T> =
  | Readonly<{ kind: 'ok'; value: T }>
  | Readonly<{ kind: 'refused'; refusal: VideoRefusal }>

export interface VideoReader {
  metadata(bytes: Uint8Array, signal?: AbortSignal): Promise<VideoAnswer<VideoMetadata>>
  read(
    bytes: Uint8Array,
    request: ReadRequest,
    signal?: AbortSignal,
  ): Promise<VideoAnswer<VideoRead>>
}

/** The shortest recording the upstream takes back, in seconds. */
export const SHORTEST_AUDIO_SECONDS = 0.0125

const BUDGET_KEYS = [
  'maxConcurrent',
  'maxVideoBytes',
  'maxFrames',
  'maxFrameEdge',
  'maxAudioSeconds',
  'timeoutMs',
] as const

/** Frames of `[start, end)` at `fps`: the i-th at `start + i / fps`, at least one. */
export function frameTimes(start: number, end: number, fps: number): readonly number[] {
  const count = Math.max(1, Math.ceil((end - start) * fps - 1e-9))
  return Array.from(
    { length: count },
    (_, index) => Math.round((start + index / fps) * 1000) / 1000,
  )
}

export function videoReader(tools: VideoTools, budget: VideoBudget): VideoReader {
  for (const key of BUDGET_KEYS)
    if (!(Number.isFinite(budget[key]) && budget[key] > 0))
      throw new RangeError(`the video budget needs a positive ${key}`)
  if (tools.ffmpeg === '' || tools.ffprobe === '')
    throw new RangeError('the video reader needs the paths of ffmpeg and ffprobe')
  const gate = slots(budget.maxConcurrent)
  const spooled = async <T>(
    bytes: Uint8Array,
    signal: AbortSignal | undefined,
    work: (dir: string, source: string) => Promise<VideoAnswer<T>>,
  ): Promise<VideoAnswer<T>> => {
    if (bytes.byteLength > budget.maxVideoBytes)
      return refused({ kind: 'too-large', reason: `over ${String(budget.maxVideoBytes)} bytes` })
    const release = await gate(signal)
    if (release === null) return refused({ kind: 'cancelled' })
    const dir = await mkdtemp(join(tmpdir(), 'omne-video-'))
    try {
      const source = join(dir, 'source')
      await writeFile(source, bytes)
      return await work(dir, source)
    } finally {
      await rm(dir, { recursive: true, force: true })
      release()
    }
  }
  const run = (command: string, args: readonly string[], signal: AbortSignal | undefined) =>
    exec(command, args, budget.timeoutMs, signal)

  const probe = async (source: string, signal: AbortSignal | undefined) => {
    const done = await run(
      tools.ffprobe,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-print_format',
        'json',
        '-show_entries',
        'format=duration:stream=codec_type,width,height,avg_frame_rate,r_frame_rate',
        source,
      ],
      signal,
    )
    if (done.kind !== 'exited') return refused(done)
    const metadata = done.code === 0 ? metadataOf(done.stdout) : null
    return metadata === null ? refused({ kind: 'unreadable' }) : ok(metadata)
  }

  return {
    metadata: (bytes, signal) => spooled(bytes, signal, (_dir, source) => probe(source, signal)),
    read: (bytes, request, signal) =>
      spooled(bytes, signal, async (dir, source) => {
        const described = await probe(source, signal)
        if (described.kind !== 'ok') return described
        const plan = planOf(request, described.value, budget)
        if ('refusal' in plan) return refused(plan.refusal)
        const work: Work = {
          ffmpeg: tools.ffmpeg,
          dir,
          source,
          run: args => run(tools.ffmpeg, args, signal),
        }
        const frames = plan.frames === null ? ok([]) : await framesOf(work, plan, plan.frames)
        if (frames.kind !== 'ok') return frames
        const audio = plan.audio === null ? ok(null) : await audioOf(work, plan.audio)
        if (audio.kind !== 'ok') return audio
        return ok({ frames: frames.value, audio: audio.value })
      }),
  }
}

type Work = Readonly<{
  ffmpeg: string
  dir: string
  source: string
  run(args: readonly string[]): Promise<Ran>
}>

async function framesOf(
  work: Work,
  plan: Plan,
  frames: FramePlan,
): Promise<VideoAnswer<readonly VideoFrame[]>> {
  const done = await work.run([
    ...INPUT(plan.start, plan.end - plan.start, work.source),
    '-map',
    '0:v:0',
    '-vf',
    frames.filter,
    '-frames:v',
    String(frames.times.length),
    '-q:v',
    '3',
    '-f',
    'image2',
    join(work.dir, 'frames-%05d.jpg'),
  ])
  if (done.kind !== 'exited') return refused(done)
  const names = (await readdir(work.dir)).filter(name => name.startsWith('frames-')).toSorted()
  if (done.code !== 0 || names.length === 0) return refused({ kind: 'unreadable' })
  const read = await Promise.all(
    names.slice(0, frames.times.length).map(async (name, index) => ({
      timestampSeconds: frames.times[index] ?? plan.start,
      jpeg: new Uint8Array(await readFile(join(work.dir, name))),
    })),
  )
  return ok(read)
}

async function audioOf(work: Work, audio: AudioPlan): Promise<VideoAnswer<VideoRead['audio']>> {
  const out = join(work.dir, 'audio.wav')
  const done = await work.run([
    ...INPUT(audio.start, audio.seconds, work.source),
    '-map',
    '0:a:0',
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-f',
    'wav',
    out,
  ])
  if (done.kind !== 'exited') return refused(done)
  if (done.code !== 0) return refused({ kind: 'unreadable' })
  return ok({ startSeconds: audio.start, wav: new Uint8Array(await readFile(out)) })
}

type FramePlan = Readonly<{ filter: string; times: readonly number[] }>
type AudioPlan = Readonly<{ start: number; seconds: number }>
type Plan = Readonly<{
  start: number
  end: number
  frames: FramePlan | null
  audio: AudioPlan | null
}>

const INPUT = (start: number, seconds: number, source: string) => [
  '-nostdin',
  '-v',
  'error',
  '-protocol_whitelist',
  'file',
  '-ss',
  start.toFixed(3),
  '-t',
  seconds.toFixed(3),
  '-i',
  source,
  '-y',
]

function planOf(
  request: ReadRequest,
  video: VideoMetadata,
  budget: VideoBudget,
): Plan | Readonly<{ refusal: VideoRefusal }> {
  const { start, frames } = request
  if (
    !(Number.isFinite(start) && Number.isFinite(request.end) && start >= 0 && request.end > start)
  )
    return { refusal: { kind: 'invalid', reason: 'the interval must have 0 <= start < end' } }
  if (frames === null && !request.audio)
    return { refusal: { kind: 'invalid', reason: 'ask for frames, audio or both' } }
  if (start >= video.durationSeconds)
    return { refusal: { kind: 'outside', durationSeconds: video.durationSeconds } }
  const end = Math.min(request.end, video.durationSeconds)
  const framePlan = frames === null ? null : frameFilter(frames, start, end, video, budget)
  if (framePlan !== null && 'refusal' in framePlan) return framePlan
  const seconds = Math.max(end - start, SHORTEST_AUDIO_SECONDS)
  if (request.audio && seconds > budget.maxAudioSeconds)
    return {
      refusal: { kind: 'too-large', reason: `over ${String(budget.maxAudioSeconds)} s of sound` },
    }
  const audio = request.audio && video.hasAudio ? { start, seconds } : null
  return { start, end, frames: framePlan, audio }
}

function frameFilter(
  frames: FrameOptions,
  start: number,
  end: number,
  video: VideoMetadata,
  budget: VideoBudget,
): FramePlan | Readonly<{ refusal: VideoRefusal }> {
  const invalid = (reason: string) => ({ refusal: { kind: 'invalid', reason } as const })
  if (!(Number.isFinite(frames.fps) && frames.fps > 0)) return invalid('fps must be positive')
  const crop = frames.crop ?? null
  if (crop !== null) {
    const whole = [crop.x, crop.y, crop.width, crop.height].every(Number.isInteger)
    if (!whole || crop.x < 0 || crop.y < 0 || crop.width < 1 || crop.height < 1)
      return invalid('a crop is whole pixels, at or right of and below the top left')
    if (crop.x + crop.width > video.width || crop.y + crop.height > video.height)
      return invalid('the crop leaves the frame')
  }
  const seen = { width: crop?.width ?? video.width, height: crop?.height ?? video.height }
  const size = frames.size ?? fitted(seen, budget.maxFrameEdge)
  if (
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width < 1 ||
    size.height < 1
  )
    return invalid('a size is whole pixels')
  if (Math.max(size.width, size.height) > budget.maxFrameEdge)
    return {
      refusal: { kind: 'too-large', reason: `a frame edge over ${String(budget.maxFrameEdge)} px` },
    }
  const times = frameTimes(start, end, frames.fps)
  if (times.length > budget.maxFrames)
    return { refusal: { kind: 'too-large', reason: `over ${String(budget.maxFrames)} frames` } }
  const filter = [
    ...(crop === null ? [] : [`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`]),
    `fps=fps=${String(frames.fps)}:eof_action=pass`,
    `scale=${String(size.width)}:${String(size.height)}`,
  ].join(',')
  return { filter, times }
}

function fitted(seen: Readonly<{ width: number; height: number }>, edge: number) {
  const scale = Math.min(1, edge / Math.max(seen.width, seen.height))
  return {
    width: Math.max(1, Math.floor(seen.width * scale)),
    height: Math.max(1, Math.floor(seen.height * scale)),
  }
}

function metadataOf(json: string): VideoMetadata | null {
  try {
    const read = JSON.parse(json) as {
      format?: { duration?: string }
      streams?: {
        codec_type?: string
        width?: number
        height?: number
        avg_frame_rate?: string
        r_frame_rate?: string
      }[]
    }
    const video = read.streams?.find(stream => stream.codec_type === 'video')
    const duration = Number(read.format?.duration)
    const fps = rate(video?.avg_frame_rate) ?? rate(video?.r_frame_rate)
    if (video?.width === undefined || video.height === undefined || fps === null) return null
    if (!(Number.isFinite(duration) && duration > 0)) return null
    return {
      durationSeconds: duration,
      width: video.width,
      height: video.height,
      sourceFps: fps,
      hasAudio: read.streams?.some(stream => stream.codec_type === 'audio') ?? false,
    }
  } catch {
    return null
  }
}

function rate(text: string | undefined): number | null {
  const [top, bottom] = (text ?? '').split('/').map(Number)
  if (top === undefined || bottom === undefined || !(top > 0 && bottom > 0)) return null
  return Math.round((top / bottom) * 1000) / 1000
}

const ok = <T>(value: T): VideoAnswer<T> => ({ kind: 'ok', value })
const refused = (refusal: VideoRefusal): VideoAnswer<never> => ({ kind: 'refused', refusal })

type Ran =
  | Readonly<{ kind: 'exited'; code: number | null; stdout: string }>
  | Readonly<{ kind: 'timeout' }>
  | Readonly<{ kind: 'cancelled' }>

function exec(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<Ran> {
  return new Promise(resolve => {
    if (signal?.aborted === true) return resolve({ kind: 'cancelled' })
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let stdout = ''
    let ended: Ran | null = null
    const stop = (why: Ran) => {
      ended ??= why
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop({ kind: 'timeout' }), timeoutMs)
    const abort = () => stop({ kind: 'cancelled' })
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    const finish = (code: number | null) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve(ended ?? { kind: 'exited', code, stdout })
    }
    child.on('error', () => finish(-1))
    child.on('close', finish)
  })
}

/** Places taken one for each caller; a caller that is cancelled before it has one leaves the line and takes none. */
function slots(count: number): (signal?: AbortSignal) => Promise<(() => void) | null> {
  let free = count
  const waiting: (() => void)[] = []
  const release = () => {
    const next = waiting.shift()
    if (next === undefined) free += 1
    else next()
  }
  return signal =>
    new Promise(resolve => {
      if (signal?.aborted === true) return resolve(null)
      if (free > 0) {
        free -= 1
        return resolve(release)
      }
      const taken = () => {
        signal?.removeEventListener('abort', left)
        resolve(release)
      }
      const left = () => {
        waiting.splice(waiting.indexOf(taken), 1)
        resolve(null)
      }
      signal?.addEventListener('abort', left, { once: true })
      waiting.push(taken)
    })
}
