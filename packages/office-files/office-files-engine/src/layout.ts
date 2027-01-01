import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { every, type TimeSource } from '@omne-harness/time-source'
import type { Drawn, LayoutAnswer, LayoutJob } from './layout-job.ts'
import { confined } from './layout-place.ts'

export type LayoutLimits = Readonly<{
  fileBytes: number
  concurrency: number
  timeMs: number
  /** What the program and all it starts may hold together. */
  memoryMegabytes: number
  images: number
  dpi: number
}>
export type LayoutKind = 'docx' | 'xlsx' | 'pptx'
export type Picture = Readonly<{ bytes: Uint8Array }> & Omit<Drawn, 'file'>
/** `unavailable`: there is no layout program for this computer, or it is not whole. */
export type Unlaid = Readonly<{
  none: 'unavailable' | 'too-large' | 'too-long' | 'too-many' | 'unreadable' | 'stopped' | 'failed'
  said: string
}>
/** The fonts a file asks for and this computer has not: what is drawn without them is of another width. */
type Laid = Readonly<{ fonts: readonly string[] }>
export type Part = Readonly<{ pages?: readonly number[]; sheet?: string; range?: string }>

const HOST = fileURLToPath(
  new URL(`./layout-host.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url),
)
const WHY: Readonly<Record<string, Unlaid['none']>> = {
  unavailable: 'unavailable',
  'input-too-large': 'too-large',
  'output-too-large': 'too-large',
  'invalid-document': 'unreadable',
  'unsupported-format': 'unreadable',
  timeout: 'too-long',
}
/** What LibreOffice says of a file it cannot make out: the program is whole, the file is not. */
const NOT_OPENED = /loadComponentFromURL/u
const UNCONFINED: Unlaid = {
  none: 'unavailable',
  said: 'this system has no way to keep it from the network and from the files of the user',
}
const STOPPED: Unlaid = { none: 'stopped', said: 'the call was stopped' }
const SAID_MOST = 2_000
const LOOK_MS = 500

function killed(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    child.kill('SIGKILL')
  }
}

const heldBy = (group: number): Promise<number> =>
  new Promise(resolve => {
    execFile('ps', ['-Ao', 'pgid=,rss='], (error, said) => {
      const held = error === null ? said.split('\n').map(line => line.trim().split(/\s+/u)) : []
      const own = held.filter(([of]) => Number(of) === group)
      resolve(own.reduce((sum, [, kilobytes]) => sum + Number(kilobytes), 0) / 1024)
    })
  })

type Run = Readonly<{
  limits: LayoutLimits
  signal: AbortSignal
  running: Set<ChildProcess>
  confine: typeof confined
  time: TimeSource
}>
function asked(
  job: LayoutJob,
  { limits, signal, running, confine, time }: Run,
): Promise<LayoutAnswer | Unlaid> {
  const program = confine([process.execPath, HOST, JSON.stringify(job)], [job.temporary, job.fonts])
  if (program === undefined) return Promise.resolve(UNCONFINED)
  const [command, ...args] = program
  const child = spawn(command, args, {
    cwd: job.temporary,
    env: {
      PATH: process.env['PATH'],
      HOME: process.env['HOME'],
      ELECTRON_RUN_AS_NODE: '1',
      TMPDIR: job.temporary,
      TEMP: job.temporary,
      TMP: job.temporary,
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    detached: true,
  })
  running.add(child)
  return new Promise(resolve => {
    let answer: LayoutAnswer | Unlaid | undefined
    let said = ''
    const end = (why: Unlaid): void => {
      answer ??= why
      killed(child)
    }
    const onAbort = (): void => end(STOPPED)
    const late = time.after(limits.timeMs + 2_000, () =>
      end({ none: 'too-long', said: `it took longer than ${String(limits.timeMs)} ms` }),
    )
    const looking = every(time, LOOK_MS, () => {
      void heldBy(child.pid ?? 0).then(held => {
        if (held > limits.memoryMegabytes)
          end({ none: 'too-large', said: `it held more than ${String(limits.memoryMegabytes)} MB` })
      })
    })
    child.stderr!.setEncoding('utf8').on('data', (text: string) => {
      said = (said + text).slice(-SAID_MOST)
    })
    child.on('message', given => {
      answer ??= given as LayoutAnswer
    })
    const settle = (): void => {
      late()
      looking()
      signal.removeEventListener('abort', onAbort)
      running.delete(child)
      resolve(answer ?? { none: 'failed', said: said.trim() || 'the program ended without a word' })
    }
    child.once('close', settle)
    child.once('error', error => {
      answer ??= { none: 'unavailable', said: error.message }
      if (child.pid === undefined) settle()
    })
    signal.addEventListener('abort', onAbort)
    if (signal.aborted) onAbort()
  })
}

/** The layout program, one file in one process of its own: it lends its sums and its pictures, and no file it writes goes to anybody. */
export function createLayout(
  limits: LayoutLimits,
  time: TimeSource,
  confine: typeof confined = confined,
) {
  const running = new Set<ChildProcess>()
  const waiting: (() => void)[] = []
  let taken = 0
  const closing = new AbortController()
  let shared: Promise<string> | undefined

  const fontsPlace = () =>
    (shared ??= realpath(tmpdir()).then(at => mkdtemp(join(at, 'omne-office-fonts-'))))
  const leave = (): void => {
    const next = waiting.shift()
    if (next === undefined) taken -= 1
    else next()
  }
  /** Whether it got its turn before it was stopped. */
  function turn(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    if (taken < limits.concurrency) {
      taken += 1
      return Promise.resolve(true)
    }
    return new Promise(resolve => {
      const settle = (isTurn: boolean): void => {
        signal.removeEventListener('abort', onAbort)
        resolve(isTurn)
      }
      const next = (): void => settle(true)
      const onAbort = (): void => {
        waiting.splice(waiting.indexOf(next), 1)
        settle(false)
      }
      waiting.push(next)
      signal.addEventListener('abort', onAbort)
    })
  }

  async function laid<T>(
    bytes: Uint8Array,
    kind: LayoutKind,
    wanted: Readonly<{ act: 'recalculate' }> | (Readonly<{ act: 'draw' }> & Part),
    given: AbortSignal,
    taking: (job: LayoutJob, done: Extract<LayoutAnswer, { done: unknown }>['done']) => Promise<T>,
  ): Promise<T | Unlaid> {
    if (bytes.byteLength > limits.fileBytes)
      return { none: 'too-large', said: `it is larger than ${String(limits.fileBytes)} bytes` }
    const signal = AbortSignal.any([given, closing.signal])
    if (!(await turn(signal))) return STOPPED
    let own: string | undefined
    try {
      if (signal.aborted) return STOPPED
      const fonts = await fontsPlace()
      own = await mkdtemp(join(await realpath(tmpdir()), 'omne-office-'))
      const temporary = join(own, 'tmp')
      await mkdir(temporary)
      const job: LayoutJob = {
        ...wanted,
        input: join(temporary, `in.${kind}`),
        output: join(temporary, wanted.act === 'draw' ? 'out' : `out.${kind}`),
        temporary,
        fonts,
        timeMs: limits.timeMs,
        fileBytes: limits.fileBytes,
        ...(wanted.act === 'draw' && { dpi: limits.dpi, images: limits.images }),
      } as LayoutJob
      await writeFile(job.input, bytes)
      const answer = await asked(job, { limits, signal, running, confine, time })
      if ('none' in answer) return answer
      if ('code' in answer) {
        if (NOT_OPENED.test(answer.said))
          return { none: 'unreadable', said: 'LibreOffice does not open it' }
        return { none: WHY[answer.code] ?? 'failed', said: answer.said }
      }
      return await taking(job, answer.done)
    } finally {
      leave()
      if (own !== undefined) await rm(own, { recursive: true, force: true, maxRetries: 3 })
    }
  }

  return {
    /** The workbook as the program saves it: only the values it holds are of use. */
    recalculated: (bytes: Uint8Array, signal: AbortSignal) =>
      laid(bytes, 'xlsx', { act: 'recalculate' }, signal, async (job, { fonts }) => ({
        fonts,
        bytes: new Uint8Array(await readFile(job.output)),
      })),
    drawn: (bytes: Uint8Array, kind: LayoutKind, part: Part, signal: AbortSignal) =>
      laid(
        bytes,
        kind,
        { act: 'draw', ...part },
        signal,
        async (job, { fonts, pages, pictures, laid: words }) => ({
          fonts,
          pages,
          laid: words,
          pictures: await Promise.all(
            pictures.map(async ({ file, ...about }): Promise<Picture> => ({
              ...about,
              bytes: new Uint8Array(await readFile(join(job.output, file))),
            })),
          ),
        }),
      ),
    programs: (): number => running.size,
    async close(): Promise<void> {
      const gone = [...running].map(
        child => new Promise<void>(resolve => child.once('close', () => resolve())),
      )
      closing.abort()
      await Promise.all(gone)
      if (shared !== undefined) await rm(await shared, { recursive: true, force: true })
    },
  }
}
export type Layout = ReturnType<typeof createLayout>
export type { Laid }
