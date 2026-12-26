import { describe, expect, it } from 'vitest'
import { RULES, longWaitComesOff } from '../src/rules/index.ts'

const PATH = 'packages/mcp/mcp/src/internal/assembly.ts'
const lines = (text: string, path = PATH) =>
  longWaitComesOff.check([{ path, text }]).map(found => found.line)

const PAUSE = `const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })`

describe('long-wait-comes-off', () => {
  it('is in the standing rule set', () => {
    expect(RULES).toContain(longWaitComesOff)
  })

  it('refuses a pause that leaves its listener on the signal when the time is up', () => {
    expect(lines(PAUSE)).toEqual([4])
  })

  it('lets a listener stand that the same function or another method of the same class takes off', () => {
    expect(
      lines(`function pause(signal: AbortSignal) {
  const end = () => signal.removeEventListener('abort', end)
  signal.addEventListener('abort', end)
}`),
    ).toEqual([])
    expect(
      lines(`class Wait {
  constructor(readonly signal: AbortSignal) { signal.addEventListener('abort', this.end) }
  end = () => {}
  settle() { this.signal.removeEventListener('abort', this.end) }
}`),
    ).toEqual([])
  })

  it('is not satisfied by a listener of another event taken off, or by one taken off elsewhere in the file', () => {
    expect(
      lines(`function a(signal: AbortSignal, page: EventTarget) {
  signal.addEventListener('abort', () => {})
  page.removeEventListener('scroll', () => {})
}`),
    ).toEqual([2])
    expect(
      lines(`const a = (s: AbortSignal) => s.addEventListener('abort', f)
const b = (s: AbortSignal) => s.removeEventListener('abort', f)`),
    ).toEqual([1])
  })

  it('leaves alone a signal the function makes itself, and other events', () => {
    expect(
      lines(`function closure() {
  const made = new AbortController()
  made.signal.addEventListener('abort', () => {}, { once: true })
  window.addEventListener('resize', () => {})
}`),
    ).toEqual([])
  })

  it.each([
    ['a name of the scope around', 'stopped'],
    ['a member of one', 'returning.promise'],
    ['a member of the object', 'this.stopping'],
  ])('refuses a race against %s', (_, entrant) => {
    expect(
      lines(`const stopped = new Promise(() => {}), returning = Promise.withResolvers()
export async function load(work: Promise<unknown>) {
  return await Promise.race([work, ${entrant}])
}`),
    ).toEqual([3])
  })

  it('lets a race stand between what the function made or was given', () => {
    expect(
      lines(`export async function within(work: Promise<unknown>, { late }: Bounds) {
  const timer = after(5)
  return await Promise.race([work, late, timer.promise, sleep(3)])
}`),
    ).toEqual([])
  })

  it('lets a registered wait stand, only in the function it is registered for', () => {
    const at = 'apps/harness-server/src/daemon-supervision.ts'
    const listens = "stop.addEventListener('abort', () => {}, { once: true })"
    const fallen = 'class Children { fallen() { return Promise.race([this.grown]) } }'
    expect(lines(`const stopAsked = stop => ${listens}\n${fallen}`, at)).toEqual([])
    expect(
      lines(
        `const stopAsked = stop => ${listens}\n${fallen}\nconst other = stop => ${listens}`,
        at,
      ),
    ).toEqual([3])
  })

  it('refuses a registration whose wait is gone', () => {
    const at = 'storage/sqlite-provider/src/close.ts'
    expect(longWaitComesOff.check([{ path: at, text: 'export const sleep = 1' }])).toHaveLength(1)
  })

  it('leaves tests, test entries and the lab alone', () => {
    for (const path of [
      'packages/mcp/mcp/tests/a.spec.ts',
      'packages/tool/tool-contract/src/testing/kit.ts',
      'packages/session/session-contract/src/testing-memory.ts',
      'apps/harness-server/src/lab/programs.ts',
    ])
      expect(lines(PAUSE, path), path).toEqual([])
  })
})
