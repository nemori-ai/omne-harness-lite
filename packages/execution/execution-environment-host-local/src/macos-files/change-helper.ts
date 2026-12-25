import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { errorCode } from '../host-paths.ts'
import { errnoError, withCode } from './errno.ts'
import { filesHelper } from './helper-program.ts'
import { createQueue } from './queue.ts'

/** One process that does the calls of one change, and holds its turns until it is gone. */
export type ChangeHelper = Readonly<{
  /** Fails with ECANCELED when the call was not made, and with EIO when it may have been and nobody says. */
  call(...fields: readonly string[]): Promise<string>
  end(): void
  kill(): void
  /** Whether it is alive to say what it did, or seen to be gone; it may be neither for as long as this. */
  isSettled(mostMs: number): Promise<boolean>
  gone: Promise<void>
}>

const CALL_MOST_MS = 60_000

type Waiting = Readonly<{ call: string; done(word: string): void; failed(error: Error): void }>

async function started(executable: string, file?: number): Promise<ChangeHelper> {
  const child = spawn(executable, [], {
    stdio: ['pipe', 'pipe', 'ignore', ...(file === undefined ? [] : [file])],
  })
  const isUp = once(child, 'spawn')
  // Without descriptors for them there are no pipes, whatever the types say.
  const { stdin, stdout }: Partial<Pick<typeof child, 'stdin' | 'stdout'>> = child
  if (!stdin || !stdout) {
    await isUp
    child.kill('SIGKILL')
    throw new Error('the helper has no pipes')
  }
  const waiting: Waiting[] = []
  let isGone = false
  let told = ''
  const forget = () => {
    isGone = true
    for (const each of waiting.splice(0)) each.failed(withCode('EIO', `${each.call}: no answer`))
  }
  const kill = () => {
    child.kill('SIGKILL')
    forget()
  }
  const gone = new Promise<void>(resolve => {
    for (const event of ['error', 'close']) child.on(event, () => resolve(forget()))
  })
  stdin.on('error', () => undefined)
  stdout.setEncoding('utf8').on('data', (part: string) => {
    const lines = (told + part).split('\n')
    told = lines.pop() ?? ''
    for (const line of lines) {
      const [, errno, word = ''] = /^(\d+) (.*)$/su.exec(line) ?? []
      const next = waiting.shift()
      if (errno === '0') next?.done(word)
      else next?.failed(errnoError(Number(errno), next.call))
    }
  })
  const helper: ChangeHelper = {
    call: (...fields) =>
      new Promise((resolve, reject) => {
        const [call = ''] = fields
        if (isGone || stdin.writableEnded) {
          reject(withCode('ECANCELED', `${call}: the helper is gone`))
          return
        }
        const timer = setTimeout(kill, CALL_MOST_MS)
        const settled =
          <T>(settle: (value: T) => void) =>
          (value: T) => {
            clearTimeout(timer)
            settle(value)
          }
        const asked: Waiting = { call, done: settled(resolve), failed: settled(reject) }
        waiting.push(asked)
        stdin.write(`${fields.join('\0')}\0\0`, error => {
          const at = error ? waiting.indexOf(asked) : -1
          if (at < 0) return
          waiting.splice(at, 1)
          asked.failed(withCode('ECANCELED', `${call}: the helper took nothing more`))
        })
      }),
    end: () => void stdin.end(),
    kill,
    async isSettled(mostMs) {
      if (!isGone) return true
      const waited = new AbortController()
      try {
        return await Promise.race([
          gone.then(() => true),
          delay(mostMs, false, { signal: waited.signal }),
        ])
      } finally {
        waited.abort()
      }
    },
    gone,
  }
  await isUp
  return helper
}

const SHORT: ReadonlySet<string | undefined> = new Set(['EMFILE', 'ENFILE', 'EAGAIN', 'ENOMEM'])

async function helperOf(file: number | undefined): Promise<ChangeHelper | undefined> {
  for (let isAgain = false; ; isAgain = true) {
    const program = await filesHelper()
    if (program.kind !== 'ready') return undefined
    try {
      return await started(program.path, file)
    } catch (error) {
      const code = errorCode(error)
      if (code === undefined || SHORT.has(code)) return undefined
      await filesHelper.spoiled(program.path)
      if (isAgain) return undefined
    }
  }
}

/** More of them at once are no faster, and each is a process. */
export const CHANGE_HELPERS = 32
const slots = createQueue(CHANGE_HELPERS)

export async function startChangeHelper(
  waitMs: number,
  file?: number,
): Promise<ChangeHelper | undefined> {
  const leave = await slots.enter([''], waitMs)
  if (leave === undefined) return undefined
  const helper = await helperOf(file).catch(() => undefined)
  if (helper === undefined) leave()
  else void helper.gone.then(leave)
  return helper
}

/** One question of a helper of its own, for who is in the middle of no change. */
export async function askOnce(
  ask: (helper: ChangeHelper) => Promise<string>,
  waitMs: number,
  file?: number,
): Promise<string | undefined> {
  const helper = await startChangeHelper(waitMs, file)
  if (helper === undefined) return undefined
  try {
    return await ask(helper)
  } finally {
    helper.end()
  }
}
