import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FacilityReason } from '@omne-harness/execution-environment-contract'
import type * as HostLocal from '@omne-harness/execution-environment-host-local'
import type { RelativePath } from '@omne-harness/workspace-contract'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TENANT } from './tenant.ts'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'

const facility = vi.hoisted(() => ({ refusals: [] as string[] }))

vi.mock('@omne-harness/execution-environment-host-local', async original => {
  const real = await original<typeof HostLocal>()
  const refusing = async ({ requestId }: { requestId: string }) => ({
    kind: 'rejected',
    requestId,
    reason: facility.refusals.shift(),
  })
  return {
    ...real,
    createHostFiles: (...input: Parameters<typeof real.createHostFiles>) => {
      const files = real.createHostFiles(...input)
      return facility.refusals.length === 0
        ? files
        : { ...files, list: refusing, search: refusing, read: refusing }
    },
  }
})

const base = realpathSync(mkdtempSync(join(tmpdir(), 'contents-replaced-')))
const at = (path: string) => {
  const { dev, ino } = statSync(base, { bigint: true })
  return { tenant: TENANT, root: base, rootIdentity: `${dev}:${ino}`, path: path as RelativePath }
}
const contents = createHostContents({ now: () => Date.now() + 60_000 })
const ASKED = {
  list: () => contents.list(at('src'), { limit: 10 }),
  find: () => contents.find(at('src'), { pattern: { by: 'name', name: 'a' }, limit: 10 }),
  read: () => contents.read(at('src/a.ts'), { from: 0, bytes: 10 }),
}

beforeEach(() => {
  facility.refusals = []
  mkdirSync(join(base, 'src'), { recursive: true })
  writeFileSync(join(base, 'src/a.ts'), 'a')
})
afterAll(() => rmSync(base, { recursive: true }))

describe.each(Object.entries(ASKED))('a place that changes while it is asked to %s', (_, ask) => {
  it.each<FacilityReason>(['notFound', 'notDirectory', 'conflict', 'unsupported'])(
    'is looked at again when the machine answers %s',
    async reason => {
      facility.refusals = [reason]
      expect(await ask()).toMatchObject({ kind: 'read' })
      facility.refusals = Array<string>(3).fill(reason)
      expect(await ask()).toEqual({ kind: 'unavailable', diagnostic: 'changing' })
    },
  )
})
