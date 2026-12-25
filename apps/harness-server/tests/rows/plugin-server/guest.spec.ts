import { mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { digestBytes } from '@omne-harness/assets'
import type { GuestModules } from '@omne-harness/execution-environment-contract'
import { createGuestModules } from '@omne-harness/execution-environment-program'
import type { Wanted } from '@omne-harness/plugin-protocol'
import { readJsonText } from '@omne-harness/json-text'
import { guestProtocol } from '@omne-harness/server-entry'
import { guestEntrySource } from '@omne-harness/tool-host-local'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { guestUnits } from '../../../src/rows/plugin-server/guest.ts'

const PROTOCOL = `import { said } from './lib/said.js'
export function make() {
  return { contract: { name: 'probe' }, handlers: { async look(_body, { ports }) {
    return { process: typeof process, require: typeof require, said, heard: await ports.echo.say({ v: 1 }) }
  } } }
}`
const SPIN = `const none = { kind: 'object', fields: {} }
const text = { kind: 'text' }
export function make() {
  return {
    contract: { name: 'spin', major: 1, operations: {
      look: { effect: 'read', limit: 'small', body: none, result: text },
      keep: { effect: 'commit', limit: 'small', body: none, result: text },
    } },
    handlers: { async look() { for (;;) {} }, async keep() { for (;;) {} } },
  }
}
export function tools() {
  return { tools: { spin: { summary: 'Spins.', params: { type: 'object', properties: {} }, effect: 'read', async run() { for (;;) {} } } } }
}`
const encoder = new TextEncoder()

async function packageOf(files: Readonly<Record<string, string>>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'guest-units-')))
  for (const [path, text] of Object.entries(files)) {
    await mkdirFor(root, path)
    await writeFile(join(root, path), text)
  }
  const listed = Object.entries(files).map(([path, text]) => ({
    path,
    digest: digestBytes(encoder.encode(text)),
  }))
  const packages = { locate: async () => ({ kind: 'local-directory', path: root }) as const }
  return { packages, listed }
}

async function mkdirFor(root: string, path: string) {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(root, path, '..'), { recursive: true })
}

const wantedOf = (files: Wanted['files']): Wanted => ({
  name: 'probe',
  version: 'sha256:1',
  members: [{ point: 'access.protocols', key: 'probe/v1', module: 'protocol.js', export: 'make' }],
  needs: [],
  files,
})
const held = { asset: 'a', version: 'v' }
const opened: GuestModules[] = []

afterAll(async () => {
  for (const each of opened) await (each as unknown as { close(): Promise<void> }).close()
})

describe('the code of a tenant plugin in the restricted execution domain (C202)', () => {
  it('runs there: no process, no require; its own files import each other; its ports go across the bridge', async () => {
    const guests = await createGuestModules()
    opened.push(guests)
    const { packages, listed } = await packageOf({
      'protocol.js': PROTOCOL,
      'lib/said.js': "export const said = 'from its own file'",
      'plugin.json': '{}',
    })
    const units = guestUnits(guests, 2_000)
    const wanted = wantedOf(listed)
    const release = units.hold('t1', wanted)
    const made = (await units.load(
      't1',
      wanted,
      held,
      packages,
      listed[0] as Wanted['files'][number],
    )) as Record<string, (host: unknown) => Promise<unknown>>
    const given = (await made['make']?.({ ports: {} })) as {
      handlers: { look(body: unknown, context: unknown): Promise<unknown> }
    }
    const { bindPorts } = await import('@omne-harness/plugin-protocol')
    const bound = bindPorts(
      {
        echo: () => () =>
          ({ say: async (input: unknown) => ({ outcome: 'done', value: input }) }) as never,
      },
      {},
    )
    const answer = await given.handlers.look({}, { ports: bound.ports })
    expect(answer).toEqual({
      process: 'undefined',
      require: 'undefined',
      said: 'from its own file',
      heard: { outcome: 'done', value: { v: 1 } },
    })
    expect(await release()).toBe(true)
  })

  it('a call that runs past its time limit has an end: a read of a protocol is basis-unavailable, a commit unknown, a tool that only reads a fault that did nothing (C301)', async () => {
    const guests = await createGuestModules({ limits: { interruptGraceMs: 500 } })
    opened.push(guests)
    const { packages, listed } = await packageOf({ 'protocol.js': SPIN })
    const units = guestUnits(guests, 300)
    const made = (await units.load(
      't1',
      wantedOf(listed),
      held,
      packages,
      listed[0] as Wanted['files'][number],
    )) as Record<string, () => Promise<unknown>>
    const bind = () => ({ ports: {}, close: () => undefined })
    const { operations } = guestProtocol(await made['make']?.(), {
      key: 'spin/v1',
      bind,
    }).contribution
    const call = { principal: 'p' } as never
    expect(await operations['look']?.(call, {} as never)).toEqual({ outcome: 'basis-unavailable' })
    expect(await operations['keep']?.(call, {} as never)).toEqual({ outcome: 'unknown' })
    const shape = {
      resultContract: describedAdoption({ owner: 'test', name: 'result', revision: '1' }),
    }
    const tools = guestEntrySource<string>(
      await made['tools']?.(),
      { key: 'spin__', plugin: 'probe', bind },
      shape,
    )
    const empty = readJsonText('{}', {
      maxBytes: 64,
      maxDepth: 2,
      maxItems: 1,
      maxMembers: 1,
      maxStringLength: 8,
      maxNumberLength: 8,
    })
    if (empty.kind !== 'ok') throw new Error('not json')
    const spinning = { principal: 'p', name: 'spin__spin', arguments: empty.value } as never
    await expect(tools.execute(spinning)).rejects.toMatchObject({
      failure: {
        kind: 'fault',
        what: expect.stringContaining('the call ran past its time limit of 300 ms'),
        effect: 'none',
      },
    })
  })

  it('a domain that is not available here fails the load with the reason, and nothing is imported into the process', async () => {
    const unqualified: GuestModules = {
      describe: () => ({ kind: 'unqualified', reason: 'no engine on this machine' }),
      load: () => Promise.reject(new Error('never')),
      call: () => Promise.reject(new Error('never')),
      unload: async () => undefined,
    }
    const { packages, listed } = await packageOf({ 'protocol.js': 'throw new Error("imported")' })
    const units = guestUnits(unqualified, 2_000)
    await expect(
      units.load('t1', wantedOf(listed), held, packages, listed[0] as Wanted['files'][number]),
    ).rejects.toThrow(
      'the restricted execution domain is not available on this server: no engine on this machine',
    )
  })
})

describe('two generations of one version share its code', () => {
  function counting() {
    const unloaded: unknown[] = []
    let loads = 0
    const guests = {
      describe: () => ({ kind: 'ready' }),
      load: async () => {
        loads += 1
        return { kind: 'loaded', handle: { n: loads }, exports: {} }
      },
      call: () => Promise.reject(new Error('never')),
      unload: async (handle: unknown) => void unloaded.push(handle),
    } as unknown as GuestModules
    return { units: guestUnits(guests, 2_000), unloaded, loads: () => loads }
  }
  const FILE = { path: 'protocol.js', digest: 'sha256:2' }
  const wanted = wantedOf([])

  it('the code is loaded once for both, and unloaded only when the last of them gives it back', async () => {
    const { units, unloaded, loads } = counting()
    const old = units.hold('t1', wanted)
    await units.load('t1', wanted, held, undefined, FILE)
    const fresh = units.hold('t1', wanted)
    await units.load('t1', wanted, held, undefined, FILE)
    expect(loads()).toBe(1)
    expect(await old()).toBe(false)
    expect(unloaded).toEqual([])
    expect(await old()).toBe(false)
    expect(await fresh()).toBe(true)
    expect(unloaded).toEqual([{ n: 1 }])
  })

  it('a new generation that fails gives the code back without unloading it from the live one', async () => {
    const { units, unloaded } = counting()
    const live = units.hold('t1', wanted)
    await units.load('t1', wanted, held, undefined, FILE)
    const failed = units.hold('t1', wanted)
    expect(await failed()).toBe(false)
    expect(unloaded).toEqual([])
    expect(await live()).toBe(true)
    expect(unloaded).toEqual([{ n: 1 }])
  })

  it('another tenant or another version holds code of its own', async () => {
    const { units, unloaded } = counting()
    const one = units.hold('t1', wanted)
    const other = units.hold('t2', wanted)
    const next = units.hold('t1', { ...wanted, version: 'sha256:9' })
    await units.load('t1', wanted, held, undefined, FILE)
    expect(await other()).toBe(true)
    expect(await next()).toBe(true)
    expect(unloaded).toEqual([])
    expect(await one()).toBe(true)
    expect(unloaded).toEqual([{ n: 1 }])
  })
})
