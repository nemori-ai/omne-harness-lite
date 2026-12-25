// The entry row in a worker of a daemon: what it tells the daemon, where it listens, and what it does when asked to claim a unit.
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { UNIT_GATE_KEY, type UnitGate } from '../../../src/unit-gate.ts'
import { connectable, freePort } from '../../support/listening.ts'
import { startTree, waitListening } from './support.ts'

const TENANT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const real = Reflect.get(process, 'send') as unknown
const sent: Record<string, unknown>[] = []
const mine = (message: unknown): boolean =>
  typeof message === 'object' && message !== null && ('control' in message || 'announce' in message)

/** Makes this process look like a child of a daemon: what it would send its parent is kept here. */
function asChild(): void {
  sent.length = 0
  Reflect.set(process, 'send', (message: unknown, ...rest: unknown[]) => {
    if (!mine(message))
      return (real as ((...args: unknown[]) => boolean) | undefined)?.call(
        process,
        message,
        ...rest,
      )
    sent.push(message as Record<string, unknown>)
    return true
  })
}
const scratches: string[] = []
afterEach(() => {
  Reflect.set(process, 'send', real)
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const until = async (met: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 400 && !met(); tries += 1)
    await new Promise(resolve => setTimeout(resolve, 5))
}

/** A row that gives the entry the unit gate a worker's session storage would give. */
function gateRow(asked: unknown[]) {
  const gate: UnitGate = {
    hold: unit => {
      asked.push(unit)
      return Promise.resolve({ kind: 'elsewhere', owner: 'worker-3' })
    },
    leaveNow: async () => false,
  }
  return defineRow({
    row: 'unit-gate',
    implementation: 'real',
    manifest: { provides: [], injects: [], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: { name: 'unit-gate', apply: ctx => void ctx.provide(UNIT_GATE_KEY, gate) },
  })
}

describe('the entry row in a worker of a daemon', () => {
  it('tells the daemon its routes, its largest body and its slot name, and claims a unit when the daemon names one', async () => {
    asChild()
    const port = await freePort()
    const asked: unknown[] = []
    const tree = startTree({
      config: { listenPort: port, unitOwner: 'worker-2', maxBodyBytes: { small: 100, input: 900 } },
      extraRows: [{ id: 'unit-gate', plugin: 'gate' }],
      extraPlugins: { gate: gateRow(asked) },
    })
    await waitListening(tree, port)
    const routes = sent.filter(message => message['announce'] === 'routes')
    expect(routes.length).toBeGreaterThan(0)
    expect(routes.at(-1)).toMatchObject({ announce: 'routes', maxBytes: 900, owner: 'worker-2' })
    expect(Array.isArray(routes.at(-1)?.['routes'])).toBe(true)
    sent.length = 0
    process.emit(
      'message',
      { control: 71, topic: 'unit', request: { adopt: `${TENANT}/s-1` } } as never,
      undefined,
    )
    await until(() => sent.some(message => message['done'] === true))
    expect(asked).toEqual([{ tenant: TENANT, session: 's-1' }])
    expect(sent).toEqual([
      { control: 71, line: { kind: 'unit', owner: 'worker-3' } },
      { control: 71, done: true },
    ])
    const run = await tree.stop()
    expect(run.result.exitCode).toBe(0)
    sent.length = 0
    process.emit('message', { control: 72, topic: 'unit', request: {} } as never, undefined)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(sent.filter(message => 'line' in message)).toEqual([])
  })

  it('names no owner when the row has none, and listens on the socket path instead of the port when it has one', async () => {
    asChild()
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'entry-worker-')))
    scratches.push(dir)
    const listenPath = join(dir, 'worker-1.sock')
    const port = await freePort()
    const tree = startTree({ config: { listenPort: port, listenPath } })
    await until(() => existsSync(listenPath))
    expect(existsSync(listenPath)).toBe(true)
    expect(await connectable('127.0.0.1', port)).toBe(false)
    const routes = sent.filter(message => message['announce'] === 'routes')
    expect(routes.length).toBeGreaterThan(0)
    expect('owner' in (routes.at(-1) ?? {})).toBe(false)
    await tree.stop()
  })
})

describe('the entry row in a process that is no child', () => {
  it('announces nothing and answers no unit question', async () => {
    Reflect.set(process, 'send', undefined)
    const port = await freePort()
    const tree = startTree({ config: { listenPort: port } })
    await waitListening(tree, port)
    const before = process.listenerCount('message')
    asChild()
    process.emit('message', { control: 73, topic: 'unit', request: {} } as never, undefined)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(sent).toEqual([])
    expect(process.listenerCount('message')).toBe(before)
    await tree.stop()
  })
})
