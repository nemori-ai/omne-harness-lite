/** @module-tag slow */
// 真的起终端，终端的公用套件照原样过。只在 macOS 上跑。
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  runConformanceCase,
  terminalFacilityConformance,
} from '@omne-harness/execution-environment-contract/testing'
import { sandboxWorld, type SandboxWorld } from './world.ts'

const skip = process.platform !== 'darwin'
async function acquired(w: SandboxWorld) {
  const got = await w.acquire({ write: w.work })
  if (got.kind !== 'acquired') throw new Error(got.kind)
  return got
}

describe('a terminal in a sandbox is one like any other', { skip }, () => {
  for (const test of terminalFacilityConformance({
    waitMs: 30_000,
    async subject() {
      const w = await sandboxWorld()
      const finishing = new Map<object, string>()
      const one = async () => {
        const got = await acquired(w)
        const env = { PATH: '/usr/bin:/bin' }
        return {
          facility: got.terminal,
          request: got.request,
          createRequest: { ...got.request(), cwd: w.work, env },
          executeRequest: (terminal: { id: string; generation: string }) => ({
            ...got.request(),
            terminal,
            script: 'printf ok',
          }),
        }
      }
      return {
        acquisitions: [await one(), await one()],
        control: {
          async start(a, terminal) {
            const done = join(w.work, `done-${finishing.size}`)
            const answer = await a.facility.execute({
              ...a.request(),
              terminal,
              script: `while [ ! -e ${done} ]; do sleep 0.05; done`,
            })
            if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
            finishing.set(answer.value, done)
            return answer.value
          },
          async finish(process) {
            await writeFile(finishing.get(process) ?? join(w.work, 'none'), '')
            await process.result
          },
          stopMode: 'forced',
          stopAnswer: 'confirmed',
          closeAnswer: 'confirmed',
        },
        dispose: () => w.close(),
      }
    },
  }))
    it(test.name, { timeout: 60_000 }, async () => {
      expect(await runConformanceCase(test)).toMatchObject({ status: 'pass' })
    })
})
