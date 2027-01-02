import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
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
import type { InstanceId, Verification } from '@omne-harness/workspace-contract'
import { createWorkspaceKind } from '@omne-harness/workspace-drb'
import type { OutsideFiles } from '@omne-harness/workspace-local'
import { workspaceMemberPorts } from '../../../src/rows/drb-resources/workspace.ts'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'
import { carriedOn, withheld } from '../../../src/rows/drb-session/held.ts'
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
      enclosing: async (_access, address) =>
        address === instance || address.startsWith(`${instance}/`)
          ? {
              kind: 'located',
              workspace: workspace.value,
              instance: INSTANCE as InstanceId,
              address: instance,
            }
          : { kind: 'none' },
    }),
    outsideFiles: () => ({ read: async () => succeed(outsideFiles) }),
    brought: async () => null,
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

  it('takes a directory for where it is, one through a link for where it leads, and keeps no path of it', async () => {
    const w = world()
    const asked = (identity: string, scope?: ResourceRef['scope']) =>
      w.kind.named!(
        { kind: 'workspace', identity, ...(scope === undefined ? {} : { scope }) },
        ASKER,
      )
    const named = (ref: ResourceRef) => ({ state: 'named', ref })
    expect(await asked(w.instance)).toEqual(named(w.member()))
    for (const path of ['docs', 'docs/', 'manual'])
      expect(await asked(join(w.instance, path)), path).toEqual(named(w.member('docs')))
    const reading = markReadonly(w.member('docs'), true)
    const scope = { directory: 'docs', readonly: true }
    expect(await asked(w.instance, scope)).toEqual(named(reading))
    const none = await asked(join(w.instance, 'not-there'))
    expect(none.state).toBe('not-found')
    for (const path of [w.outside, join(w.instance, 'away')])
      expect(await asked(path), path).toEqual(none)
    expect(w.asked).toEqual([])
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
        const { files: joined } = directoriesOf({ members: each }, [])
        const [docs] = members
        const mark = { mark: 'drb_00000001/m1#1', ref: docs!.ref, name: 'm1', attached: true }
        const given = [{ ...mark, gave: docs!.gave, lets: [] }]
        const none = { carried: [], moves: [] }
        const carried = carriedOn(given, none, 'drb_00000001', [])
        const standing = { files: joined, places: [], writes: [] }
        const { files } = withheld(standing, carried, 'drb_00000001')
        const writes = (path: string) =>
          withinScope(files, 'write', join(w.instance, path), 'posix')
        expect([writes('a.md'), writes('src/a.md')]).toEqual([false, false])
        expect(withinScope(files, 'read', join(w.instance, 'src/a.md'), 'posix')).toBe(true)
      }
    },
  )

  it('gives no root by way of a link, leading out of the instance or not, until the directory is there again', async () => {
    const w = world()
    const [away, manual] = [join(w.instance, 'away'), join(w.instance, 'manual')]
    expect(await w.ports.place(ASKER, away, w.instance)).toEqual({ kind: 'linked', leads: null })
    const docs = join(w.instance, 'docs')
    expect(await w.ports.place(ASKER, manual, w.instance)).toEqual({ kind: 'linked', leads: docs })
    expect(await w.ports.place(ASKER, join(manual, 'deeper'), w.instance)).toMatchObject({
      kind: 'linked',
    })
    for (const name of ['away', 'manual']) {
      expect((await w.kind.contributes(w.member(name), ASKER)).roots).toEqual([])
      expect((await w.kind.availability(w.member(name), ASKER)).state).toBe('unavailable')
    }
    unlinkSync(manual)
    mkdirSync(manual)
    expect((await w.kind.contributes(w.member('manual'), ASKER)).roots).toMatchObject([
      { directory: manual },
    ])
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
      brought: async () => null,
    })
    expect(await absent.verify(ASKER, { workspace: 'x', instance: INSTANCE as never })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the workspace row is not there',
    })
  })
})
