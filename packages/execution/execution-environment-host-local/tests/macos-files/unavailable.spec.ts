import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { HostFileDiagnostic } from '../../src/host-file-batch.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'
import { hostObjectToken } from '../../src/host-files.ts'
import { createMacosFiles } from '../../src/macos-files/facility.ts'
import { createMacosRootIdentity, type MacosRootIdentity } from '../../src/macos-files/paths.ts'
import { macosFilesPrerequisite } from '../../src/macos-files/prerequisite.ts'

vi.mock('../../src/macos-files/transport.ts', () => ({
  filesHelper: async () => ({ kind: 'missing', missing: 'compile' }),
  invoke: async () => 'unavailable',
}))

const root = realpathSync(mkdtempSync(join(tmpdir(), 'macos-unavailable-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const unbounded = {
  read: async () => ({ kind: 'unknown' as const, requestId: 'unbounded' }),
  stat: async () => ({ kind: 'unknown' as const, requestId: 'unbounded' }),
  write: async () => ({ kind: 'unknown' as const, requestId: 'unbounded' }),
}

function files(
  write: MacosRootIdentity | undefined,
  prerequisite: () => Promise<boolean>,
  told: HostFileDiagnostic[],
) {
  return createMacosFiles({
    rootIdentity: { read: undefined, write: write === undefined ? undefined : () => write },
    limits: hostFilesLimits(),
    scope: {},
    unbounded,
    prerequisite,
    issue: object => ({ object, generation: '1' }),
    objectOf: hostObjectToken,
    diagnose: diagnostic => told.push(diagnostic),
  })
}

const request = (requestId: string, path: string) => ({
  requestId,
  access: { principal: 'p', tenant: { organization: 'o', account: 'a' } },
  origin: 'origin-1',
  binding: { kind: 'host_machine' },
  named: { token: '1:2' },
  path,
})
const unavailable = (requestId: string) => ({ kind: 'rejected', requestId, reason: 'unavailable' })

describe('a macOS files request refused unavailable for what the host lacks', () => {
  it('tells which root could not be read, for which request', async () => {
    const told: HostFileDiagnostic[] = []
    const lost = files(
      async () => undefined,
      async () => true,
      told,
    )
    const write = {
      ...request('w-1', join(root, 'a.txt')),
      bytes: new Uint8Array(),
      mode: 'create',
    }
    expect(await lost.write(write as never)).toEqual(unavailable('w-1'))
    expect(told).toEqual([
      { kind: 'filesUnavailable', source: 'root', operation: 'write', requestId: 'w-1' },
    ])
  })

  it('tells that the prerequisite is not met, for which request', async () => {
    const told: HostFileDiagnostic[] = []
    const unmet = files(createMacosRootIdentity(root), async () => false, told)
    const mkdir = { ...request('m-1', join(root, 'score')), parents: false }
    expect(await unmet.mkdir(mkdir as never)).toEqual(unavailable('m-1'))
    expect(told).toEqual([
      { kind: 'filesUnavailable', source: 'prerequisite', operation: 'mkdir', requestId: 'm-1' },
    ])
  })

  it('tells that the helper is not ready, for which request', async () => {
    const told: HostFileDiagnostic[] = []
    const helperless = files(createMacosRootIdentity(root), async () => true, told)
    const list = { ...request('l-1', root) }
    expect(await helperless.list(list as never)).toEqual(unavailable('l-1'))
    expect(told).toEqual([
      { kind: 'filesUnavailable', source: 'helper', operation: 'list', requestId: 'l-1' },
    ])
  })
})

describe('the macOS files prerequisite', () => {
  it('is probed again after a probe that was not satisfied, and kept once it is', async () => {
    const answers = ['unsatisfied', 'unknown', 'satisfied'] as const
    let probes = 0
    const prerequisite = macosFilesPrerequisite(
      undefined,
      async () => answers[probes++] ?? 'unknown',
    )
    expect(await prerequisite()).toBe(false)
    expect(await prerequisite()).toBe(false)
    expect(await prerequisite()).toBe(true)
    expect(await prerequisite()).toBe(true)
    expect(probes).toBe(3)
  })
})
