import { mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { digestBytes } from '@omne-harness/assets'
import type { GuestModules } from '@omne-harness/execution-environment-contract'
import { createGuestModules } from '@omne-harness/execution-environment-program'
import type { Wanted } from '@omne-harness/plugin-protocol'
import { guestUnits } from '../../../src/rows/plugin-server/guest.ts'

const PROTOCOL = `import { said } from './lib/said.js'
export function make() {
  return { contract: { name: 'probe' }, handlers: { async look(_body, { ports }) {
    return { process: typeof process, require: typeof require, said, heard: await ports.echo.say({ v: 1 }) }
  } } }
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
    await units.unload('t1', wanted)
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
