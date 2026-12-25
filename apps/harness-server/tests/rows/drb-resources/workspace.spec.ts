import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  type Asker,
  type DrbId,
  type MemberId,
  type ResourceRef,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import { withinScope } from '@omne-harness/execution-environment-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import type { Verification } from '@omne-harness/workspace-contract'
import { createWorkspaceKind } from '@omne-harness/workspace-drb'
import type { OutsideFiles } from '@omne-harness/workspace-local'
import { workspaceMemberPorts } from '../../../src/rows/drb-resources/workspace.ts'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'
import { opens } from '../../../src/rows/drb-session/widening.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const INSTANCE = 'wsi_abcdefghjkmnpqrstvwxyz2345'
const ASKER: Asker = { tenant: drbTenantOf(fixtureTenant('a'))!, principal: 'work' }

function world(outsideFiles: OutsideFiles = 'none') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'drb-workspace-')))
  const instance = join(base, 'instance')
  const outside = join(base, 'outside')
  mkdirSync(join(instance, 'docs'), { recursive: true })
  mkdirSync(outside)
  symlinkSync(outside, join(instance, 'away'))
  symlinkSync('docs', join(instance, 'manual'))
  const workspace = workspaceCodec.parse('wsp_00000000000000000000000001')
  if (!workspace.ok) throw new Error('fixture: workspace')
  const asked: unknown[] = []
  const verified = {
    kind: 'attachable',
    directory: instance,
    attachment: {},
    evidence: {},
  } as unknown as Verification
  const ports = workspaceMemberPorts({
    now: () => '2026-12-02T09:00:00.000Z',
    instances: () => ({
      verify: async (_access, at) => {
        asked.push(at)
        return verified
      },
    }),
    outsideFiles: () => ({ read: async () => succeed(outsideFiles) }),
  })
  const text = { value: 'wsp_00000000000000000000000001' }
  const member = (directory?: string): ResourceRef => ({
    kind: 'workspace',
    identity: text.value,
    scope: directory === undefined ? { instance: INSTANCE } : { instance: INSTANCE, directory },
  })
  return { kind: createWorkspaceKind(ports), ports, instance, outside, member, asked }
}

describe('the workspace kind of DRB over the workspace row', () => {
  it('gives a directory under the instance as a root reaching the directory under the setting', async () => {
    const w = world()
    const given = await w.kind.contributes(w.member('docs'), ASKER)
    const docs = join(w.instance, 'docs')
    expect(given.roots).toEqual([
      {
        directory: docs,
        name: 'docs',
        writable: true,
        scope: { read: docs, write: docs },
        within: w.instance,
      },
    ])
    expect(w.asked).toEqual([{ workspace: expect.anything(), instance: INSTANCE }])
  })

  it.each<OutsideFiles>(['none', 'read', 'read-write'])(
    'marked for reading only, is read and not written whatever else is attached, with files outside set to %s',
    async setting => {
      const w = world(setting)
      const above = join(w.instance, '..')
      const held = async (ref: ResourceRef, id: string): Promise<SelectedMember> => ({
        from: [id as MemberId],
        within: 'drb_00000001' as DrbId,
        ref,
        role: { name: id, purpose: '' },
        directory: true,
        gave: { state: 'given', roots: (await w.kind.contributes(ref, ASKER)).roots },
      })
      const wide: SelectedMember = {
        ...(await held(w.member('docs'), 'm2')),
        gave: {
          state: 'given',
          roots: [
            { directory: above, name: 'm2', writable: true, scope: { read: above, write: above } },
          ],
        },
      }
      const members = [await held(markReadonly(w.member(), true), 'm1'), wide]
      for (const each of [members, members.toReversed()]) {
        const { files } = directoriesOf({ members: each }, [])
        const writes = (path: string) =>
          withinScope(files, 'write', join(w.instance, path), 'posix')
        expect([writes('a.md'), writes('src/a.md')]).toEqual([false, false])
        expect(withinScope(files, 'read', join(w.instance, 'src/a.md'), 'posix')).toBe(true)
      }
    },
  )

  it('reads no root for a directory whose link leads outside the instance, and says so', async () => {
    const w = world()
    const away = join(w.instance, 'away')
    await expect(w.kind.contributes(w.member('away'), ASKER)).rejects.toThrow(
      `the directory ${away} leads outside its workspace instance ${w.instance}`,
    )
    expect(await w.ports.place(ASKER, away, w.instance)).toEqual({
      kind: 'unavailable',
      diagnostic: `the directory ${away} leads outside its workspace instance ${w.instance}`,
    })
  })

  it('is where a link inside the instance leads, so a place that left for reading only is not written by another name of it', async () => {
    const w = world('read-write')
    const [docs, manual] = [w.member('docs'), w.member('manual')]
    const placeOf = async (at: ResourceRef): Promise<SelectedMember> => ({
      from: [],
      within: null,
      ref: at,
      role: { name: 'it', purpose: '' },
      directory: true,
      gave: { state: 'given', roots: (await w.kind.contributes(at, ASKER)).roots },
    })
    const linked = await placeOf(manual)
    expect(linked.gave).toMatchObject({
      roots: [{ directory: join(w.instance, 'docs'), name: 'manual' }],
    })
    const kept = [await placeOf(markReadonly(docs, true))]
    const attached = { before: [], after: [linked], named: [linked] }
    expect(opens({ ...attached, kept: [] })).toEqual({ kind: 'no' })
    expect(opens({ ...attached, kept }).kind).toBe('opens')
  })

  it('answers not-permitted for a workspace that is no workspace identity, and unavailable without the row', async () => {
    const w = world()
    expect(await w.ports.verify(ASKER, { workspace: 'nope', instance: INSTANCE as never })).toEqual(
      {
        kind: 'not-permitted',
      },
    )
    const absent = workspaceMemberPorts({
      now: () => '2026-12-02T09:00:00.000Z',
      instances: () => undefined,
      outsideFiles: () => undefined,
    })
    expect(await absent.verify(ASKER, { workspace: 'x', instance: INSTANCE as never })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the workspace row is not there',
    })
  })
})
