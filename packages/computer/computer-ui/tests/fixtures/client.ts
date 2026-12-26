import type { ComputerSight, ComputerWindowView } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { vi } from 'vitest'
import type { ComputerClient } from '../../src/index.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}' as unknown as TenantId
export const SESSION = '0123456789abcdef'.repeat(4)

export const view = (window: string, more: object = {}) =>
  ({
    window,
    app: { run: 'notes#1', name: 'Notes', locked: false },
    title: `Plan ${window}`,
    session: SESSION,
    busy: false,
    hold: { holder: 'agent', locked: false },
    ...more,
  }) as ComputerWindowView
export const mine = (more: object = {}) => ({
  holder: 'person' as const,
  locked: false,
  operating: true,
  asked: false,
  ...more,
})

export type Answer = Readonly<{ outcome: string; body?: unknown }> | Error
const DONE = { outcome: 'succeeded', body: {} }

/** Values the test pushes, given out one at a time until it is ended or left. */
function stream<T>(signal: AbortSignal) {
  const waiting: T[] = []
  let end: unknown
  let wake = () => {}
  signal.addEventListener('abort', () => wake())
  const values = (async function* () {
    for (;;) {
      if (signal.aborted) return { kind: 'aborted' }
      const next = waiting.shift()
      if (next !== undefined) yield next
      else if (end !== undefined) return end
      else await new Promise<void>(resolve => (wake = resolve))
    }
  })()
  return {
    signal,
    values,
    push: (...more: T[]) => (waiting.push(...more), wake()),
    end: (how: unknown) => ((end = how), wake()),
  }
}

/** A client the test scripts: each operation answers what was set last, and every call is kept. */
export function fakeClient(windows: readonly ComputerWindowView[]) {
  const calls: [string, any][] = []
  const script: Record<string, Answer> = {
    'list-windows': { outcome: 'succeeded', body: { locked: false, windows, unplaced: 0 } },
    'read-window': { outcome: 'succeeded', body: windows[0] },
    'take-window': DONE,
    'use-window': DONE,
    'return-window': DONE,
    'lock-window': DONE,
    'unlock-window': DONE,
    'lock-app': DONE,
    'unlock-app': DONE,
    'read-keep-out': new Error('not here'),
  }
  const changes: ReturnType<typeof stream<{ kind: 'changed' }>>[] = []
  const sights: (ReturnType<typeof stream<ComputerSight>> & { open: any })[] = []
  const client = {
    ...Object.fromEntries(
      Object.keys(script).map(name => [
        name,
        async (body: unknown) => {
          calls.push([name, body])
          const answer = script[name]!
          if (answer instanceof Error) throw answer
          return answer
        },
      ]),
    ),
    observe: {
      'observe-desktop'(_open: unknown, { signal }: { signal: AbortSignal }) {
        const opened = stream<{ kind: 'changed' }>(signal)
        changes.push(opened)
        return opened.values
      },
      'observe-window'(open: unknown, { signal }: { signal: AbortSignal }) {
        const opened = { ...stream<ComputerSight>(signal), open }
        sights.push(opened)
        return opened.values
      },
    },
  }
  const asked = (name: string) => calls.filter(([each]) => each === name).map(([, body]) => body)
  return { client: client as unknown as ComputerClient, asked, script, changes, sights }
}

/** A decoder that draws each picture at once. */
export function stubDecoder(): void {
  class FakeDecoder {
    state = 'unconfigured'
    readonly #given: { output: (frame: unknown) => void }
    #size = { displayWidth: 0, displayHeight: 0 }
    constructor(given: { output: (frame: unknown) => void }) {
      this.#given = given
    }
    configure({ codedWidth, codedHeight }: { codedWidth: number; codedHeight: number }) {
      this.state = 'configured'
      this.#size = { displayWidth: codedWidth, displayHeight: codedHeight }
    }
    decode({ timestamp }: { timestamp: number }) {
      this.#given.output({ ...this.#size, timestamp, close: () => undefined })
    }
    close() {
      this.state = 'closed'
    }
  }
  vi.stubGlobal('VideoDecoder', FakeDecoder)
  const chunk = class {
    readonly timestamp: number
    constructor({ timestamp }: { timestamp: number }) {
      this.timestamp = timestamp
    }
  }
  vi.stubGlobal('EncodedVideoChunk', chunk)
}
export const picture = (
  number: number,
  codec?: string,
  past?: Extract<ComputerSight, { kind: 'picture' }>['past'],
): ComputerSight => ({
  kind: 'picture',
  number,
  ...(codec === undefined ? {} : { codec }),
  ...(past === undefined ? {} : { past }),
  width: 800,
  height: 400,
  bytes: new Uint8Array([number]) as Uint8Array<ArrayBuffer>,
})
