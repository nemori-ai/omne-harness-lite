/** @module-tag slow */
// 编译规则与起关住的进程都要起子进程，只在 macOS 上跑。
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer, type AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ANY_SLOT,
  compileProfile,
  placeParameters,
  slotName,
} from '../src/macos-seatbelt/profile.ts'
import { launcherProgram } from '../src/macos-seatbelt/programs.ts'
import { createListeningReader, listeningIn } from '../src/macos-seatbelt/listening.ts'
import type { Area } from '@omne-harness/execution-environment-sandbox'

describe(
  'rules compiled once and filled for each start',
  { skip: process.platform !== 'darwin' },
  () => {
    let directory = ''
    let launcher = ''
    beforeAll(async () => {
      directory = await mkdtemp('/private/tmp/omne-profile-')
      const found = await launcherProgram()
      if (found.kind !== 'ready') throw new Error('no launcher')
      launcher = found.path
    })
    afterAll(() => rm(directory, { recursive: true, force: true }))

    const input = { sharedTemporary: '/private/var/folders/x/T', slots: 12, open: [] }

    it('filled for a slot it lets at that one and at no other, whatever the names of the two', async () => {
      const base = await realpath(await mkdtemp('/private/tmp/omne-slots-'))
      const slots = [0, 1, 7, 10, 42, 99, 100, 255, 256, 4_096, 1_234_567, 9_999_999]
      try {
        for (const slot of slots) await mkdir(join(base, slotName(slot)))
        const areas: readonly Area[] = [
          { path: base, as: 'absent' },
          { path: join(base, ANY_SLOT), as: 'write' },
        ]
        const any = await compileProfile(launcher, { ...input, areas }, directory)
        const script = `cd ${base}; for d in ${slots.map(slotName).join(' ')}; do (echo x > $d/f) 2>/dev/null && echo $d; done; true`
        for (const slot of slots) {
          const rules = join(directory, slotName(slot))
          await writeFile(rules, any.fill({ mark: 'm'.repeat(20), slot, door: null, closed: [] }))
          const said = execFileSync(launcher, ['-b', rules, '--', '/bin/sh', '-c', script], {
            encoding: 'utf8',
          })
          expect(said.trim()).toBe(slotName(slot))
        }
      } finally {
        await rm(base, { recursive: true, force: true })
      }
    })
    it('takes no more ports than it has room for, and no mark of another length', async () => {
      const made = await compileProfile(launcher, { ...input, slots: 1, areas: [] }, directory)
      const filling = { mark: 'm'.repeat(20), slot: 0, door: null, closed: [1] }
      expect(made.fill(filling).length).toBeGreaterThan(1000)
      expect(() => made.fill({ ...filling, closed: [1, 2] })).toThrow(RangeError)
      expect(() => made.fill({ ...filling, mark: 'short' })).toThrow(RangeError)
    })

    it('reads who listens, also below a program nobody signed, and says when it cannot tell', async () => {
      const server = createServer()
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as AddressInfo
      const read = createListeningReader()
      try {
        for (const known of [port, null, port]) expect((await read(known))?.has(port)).toBe(true)
        expect(await read(1)).toBeUndefined()
      } finally {
        server.close()
      }
    })
  },
)

it('gives the way to a place that is seen inside one that is not, after what hides it', () => {
  const at = '/Users/me/state'
  expect(
    placeParameters([
      { path: at, as: 'absent' },
      { path: `${at}/a/work`, as: 'write' },
    ]),
  ).toEqual([
    `AREA_0=hidden:${at}`,
    `AREA_1=pass:${at}`,
    `AREA_2=pass:${at}/a`,
    `AREA_3=write:${at}/a/work`,
  ])
})

it('finds the ports of what listens in the table the system prints', () => {
  const lines = [
    'tcp4  0  0  127.0.0.1.8787  *.*          LISTEN       0  0  131072  131072  AirPlay Receiver:812  00100 00000106 1b8d  1 0 0',
    'tcp6  0  0  *.22            *.*          LISTEN       0  0  131072  131072  2.1.358:41  00180 00000006 1b8e  1 0 0',
    'tcp4  0  0  10.0.0.2.51000  1.2.3.4.443  ESTABLISHED  0  0  131072  131072  node:9  00102 00000000 1b8f  1 0 0',
  ]
  expect([...listeningIn(lines.join('\n'))]).toEqual([
    [8787, 812],
    [22, 41],
  ])
})
