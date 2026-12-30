import { onTestFailed, onTestFinished } from 'vitest'
import { sleep } from './listening.ts'

/**
 * Waits for what is bound to come, however slow the machine: the test's own timeout is the only bound. A test that is
 * over stops waiting, and a failed one prints the last value it read.
 */
export async function pollUntil<T>(
  what: string,
  read: () => T | Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  let value = await read()
  let testOver = false
  onTestFinished(() => {
    testOver = true
  })
  onTestFailed(() => {
    if (!done(value)) process.stderr.write(`${what} had not happened: ${JSON.stringify(value)}\n`)
  })
  while (!done(value)) {
    if (testOver) throw new Error(`${what} did not happen: ${JSON.stringify(value)}`)
    await sleep(200)
    value = await read()
  }
  return value
}
