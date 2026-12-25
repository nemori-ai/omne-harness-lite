import { spawn } from 'node:child_process'
import { errnoError, withCode } from './errno.ts'
import { filesHelper } from './helper-program.ts'
import { createQueue } from './queue.ts'

/** One process that does the calls of one change, and holds its turns until it is gone. */
export type ChangeHelper = Readonly<{
  /** Fails with ECANCELED when the call was not made, and with EIO when it may have been and nobody says. */
  call(...fields: readonly string[]): Promise<string>
  end(): void
  gone: Promise<void>
}>

const CALL_MOST_MS = 60_000

type Waiting = Readonly<{ call: string; done(word: string): void; failed(error: Error): void }>

function started(executable: string, file?: number): Promise<ChangeHelper> {
  const child = spawn(executable, [], {
    stdio: ['pipe', 'pipe', 'ignore', ...(file === undefined ? [] : [file])],
  })
  const { stdin, stdout } = child
  if (stdin === null || stdout === null) throw new Error('the helper has no pipes')
  const waiting: Waiting[] = []
  let isGone = false
  let told = ''
  const gone = new Promise<void>(resolve => {
    const leave = () => {
      isGone = true
      for (const each of waiting.splice(0)) each.failed(withCode('EIO', `${each.call}: no answer`))
      resolve()
    }
    child.on('error', leave)
    child.on('close', leave)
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
        const timer = setTimeout(() => child.kill('SIGKILL'), CALL_MOST_MS)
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
    gone,
  }
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => resolve(helper))
  })
}

/** More of them at once are no faster, and each is a process. */
export const CHANGE_HELPERS = 32
const slots = createQueue(CHANGE_HELPERS)

/** Undefined where there is none to start, or no room for one in time. */
export async function startChangeHelper(
  waitMs: number,
  file?: number,
): Promise<ChangeHelper | undefined> {
  const leave = await slots.enter([''], waitMs)
  if (leave === undefined) return undefined
  const program = await filesHelper()
  const helper =
    program.kind === 'ready' ? await started(program.path, file).catch(() => undefined) : undefined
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
