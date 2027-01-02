import { describe, expect, it } from 'vitest'
import type { BodyContract, CategoryView } from '@omne-harness/assets'
import {
  access,
  accountCodec,
  organizationCodec,
  tenant,
  workspaceCodec,
} from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  runIdOf,
  type AdoptionEvidenceCommand,
  type RunId,
  type SessionAccess,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import type { SourceAdoption, WorkspaceSources } from '@omne-harness/workspace-contract'
import {
  adoptRunSources,
  adoptWorkspace,
  type RunSourcesPorts,
} from '../../../src/rows/adoption-sources/run-sources.ts'
import { selectionKey } from '../../../src/rows/tenant-assets/selected-turns.ts'
import { drbOverMemory, type Given } from '../tenant-assets/drb-support.ts'

const organization = organizationCodec.parse('org_0123456789abcdefghjkmnpqrs')
const account = accountCodec.parse('acc_0123456789abcdefghjkmnpqrs')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
const SESSION = 'ses_1' as SessionId
const WHO: SessionAccess<unknown> = {
  ...access('caller', tenant(organization.value, account.value)),
  session: SESSION,
}
const WORKSPACE = testingWorkspace('wsp_abcdefghjkmnpqrstvwxyz2345')
const START = { kind: 'startRun', input: { entry: 'input' } } as unknown as Extract<
  AdoptionEvidenceCommand,
  { kind: 'startRun' }
>
const workspaceText = (workspace: typeof WORKSPACE) => {
  const encoded = workspaceCodec.encode(workspace)
  if (!encoded.ok) throw new Error('workspace')
  return encoded.value
}
const ADOPTED: SourceAdoption = {
  kind: 'adopted',
  reading: { workspace: WORKSPACE, instance: 'wsi_1' as never, revision: 1, packages: [] },
  fresh: true,
  reason: null,
}

const snapshot = (over: Partial<Record<keyof WorkSnapshot, unknown>> = {}) =>
  ({
    session: SESSION,
    lifecycle: 'active',
    frozen: null,
    run: { kind: 'none' },
    awaitingPerson: false,
    pending: ['inp_first'],
    creation: { workspace: WORKSPACE, workspaceAttachment: { instance: 'wsi_1', basis: 'b' } },
    changes: [],
    revisions: { workspace: '0', declarations: '0' },
    ...over,
  }) as unknown as WorkSnapshot

const contract = (category: string, namespace?: string): BodyContract =>
  ({
    category,
    ...(namespace === undefined
      ? {}
      : { layout: { namespace, limits: { files: 1, fileBytes: 1, totalBytes: 1 } } }),
  }) as unknown as BodyContract

function world(read: RunSourcesPorts['readWork'], adopt?: WorkspaceSources<unknown>['adopt']) {
  const contracts = [contract('skill', 'skills'), contract('note')]
  const categories: CategoryView = {
    list: () => contracts.map(each => ({ category: each.category }) as never),
    lookup: category => contracts.find(each => each.category === category),
    describe: () => undefined,
    atPoint: () => undefined,
    effectOf: () => undefined,
    portraitOf: () => undefined,
    elsewhereOf: () => undefined,
  }
  const adopted: unknown[] = []
  const reported: string[] = []
  const sources = {
    adopt: async (who: unknown, input: unknown) => {
      adopted.push({ who, input })
      return adopt === undefined ? ADOPTED : adopt(who as never, input as never)
    },
  } as unknown as WorkspaceSources<unknown>
  const ports: RunSourcesPorts = {
    readWork: read,
    sources: () => sources,
    categories: () => categories,
    drb: () => undefined,
    report: reason => void reported.push(reason),
    caughtUp: async () => undefined,
  }
  return { ports, adopted, reported }
}

describe('adopting the sources of the workspace when a run starts', () => {
  it('adopts once under the key of the run the command starts, with the layouts of the categories that have one', async () => {
    const w = world(async () => succeed(snapshot()))
    await adoptRunSources(w.ports, START, WHO)
    expect(w.adopted).toEqual([
      {
        who: WHO,
        input: {
          workspace: WORKSPACE,
          instance: 'wsi_1',
          key: runIdOf(SESSION, 'inp_first' as never, null),
          layouts: [{ category: 'skill', namespace: 'skills', limits: expect.any(Object) }],
        },
      },
    ])
    expect(w.reported).toEqual([])
    const before = 'run_before' as RunId
    const after = world(async () =>
      succeed(snapshot({ run: { kind: 'terminal', terminal: { run: before } } })),
    )
    await adoptRunSources(after.ports, START, WHO)
    expect((after.adopted[0] as { input: { key: string } }).input.key).toBe(
      runIdOf(SESSION, 'inp_first' as never, before),
    )
  })

  it('adopts nothing for a session at no workspace, or a command that starts no run', async () => {
    const none = world(async () => succeed(snapshot({ creation: { workspace: null } })))
    await adoptRunSources(none.ports, START, WHO)
    const busy = world(async () => succeed(snapshot({ run: { kind: 'active' } })))
    await adoptRunSources(busy.ports, START, WHO)
    const unknown = world(async () => succeed(snapshot()))
    await adoptRunSources(unknown.ports, START, undefined)
    for (const w of [none, busy, unknown]) expect([w.adopted, w.reported]).toEqual([[], []])
  })

  it('reports and goes on when the session, the sources or the adoption cannot be had', async () => {
    const cases = [
      [world(() => undefined), 'the session cannot be read'],
      [
        world(async () => fail({ kind: 'unavailable' }) as never),
        'the session read answered unavailable',
      ],
      [
        world(async () => {
          throw new Error('gone')
        }),
        'adopting the workspace sources threw: Error: gone',
      ],
      [
        world(
          async () => succeed(snapshot()),
          async () => ({ kind: 'not-permitted' }),
        ),
        'the workspace sources answered not-permitted',
      ],
      [
        world(
          async () => succeed(snapshot()),
          async () => {
            throw new Error('disk')
          },
        ),
        'adopting the workspace sources threw: Error: disk',
      ],
    ] as const
    for (const [w, reason] of cases) {
      await expect(adoptRunSources(w.ports, START, WHO)).resolves.toBeUndefined()
      expect([w.adopted.length > 0 || w.reported.length > 0, w.reported]).toEqual([true, [reason]])
    }
    for (const missing of ['sources', 'categories'] as const) {
      const absent = world(async () => succeed(snapshot()))
      await adoptRunSources({ ...absent.ports, [missing]: () => undefined }, START, WHO)
      expect([absent.adopted, absent.reported]).toEqual([[], ['the workspace sources are absent']])
    }
  })
})

const GAVE_NOTHING = 'these gave nothing: m0 (the resource kind "test.source" did not answer: away)'

describe('adopting the sources a DRB gives when a run starts', () => {
  const OTHER = testingWorkspace('wsp_bcdefghjkmnpqrstvwxyz23456')
  const source = (workspace: typeof WORKSPACE, instance: string): Given => ({
    key: `workspace:${instance}`,
    source: { kind: 'workspace', workspace: workspaceText(workspace), instance },
  })
  const asset: Given = { key: 'asset:tenant/x', source: { kind: 'asset', asset: 'tenant/x' } }

  async function drbWorld(given: readonly Given[]) {
    const drb = drbOverMemory()
    const id = await drb.make(WHO, given)
    const atDrb = snapshot({ creation: { workspace: null, drb: { drb: id, basis: 'b' } } })
    const w = world(async () => succeed(atDrb))
    const ports: RunSourcesPorts = { ...w.ports, drb: () => drb.services() }
    const recorded = async (key: string) =>
      drb.services().selection.adopted(drb.asker(WHO), selectionKey(key, '0'))
    return { ...w, drb, id, atDrb, ports, recorded }
  }
  const keysOf = (adopted: readonly unknown[]) =>
    adopted.map(each => (each as { input: { key: string } }).input.key)

  it('has the DRB record what it gave under the key once, adopts each workspace it gave under its own key, and keeps it across a restart', async () => {
    const w = await drbWorld([source(OTHER, 'wsi_2'), asset, source(WORKSPACE, 'wsi_1')])
    expect(await adoptWorkspace(w.ports, WHO, w.atDrb, 'run-1')).toBeNull()
    expect(keysOf(w.adopted)).toEqual(['run-1\nworkspace:wsi_2', 'run-1\nworkspace:wsi_1'])
    const recorded = await w.recorded('run-1')
    expect(recorded).toMatchObject({
      kind: 'done',
      value: {
        state: 'usable',
        revision: 1,
        layer: [{ key: 'workspace:wsi_2' }, asset, { key: 'workspace:wsi_1' }],
      },
    })
    const asked = w.drb.state.asked
    w.drb.reopen()
    expect(await adoptWorkspace(w.ports, WHO, w.atDrb, 'run-1')).toBeNull()
    expect([w.drb.state.asked, await w.recorded('run-1')]).toEqual([asked, recorded])
    expect(await adoptWorkspace(w.ports, WHO, w.atDrb, 'run-2')).toBeNull()
    expect(w.drb.state.asked).toBe(asked + 3)
  })

  it('reports what a run is without: all of its sources, or the part of a member that gave nothing; the next run asks that one again', async () => {
    const unread = await drbWorld([source(WORKSPACE, 'wsi_1')])
    unread.drb.state.failing = true
    expect(await adoptWorkspace(unread.ports, WHO, unread.atDrb, 'run-1')).toBe(GAVE_NOTHING)
    expect([unread.adopted.length, await unread.recorded('run-1')]).toMatchObject([
      0,
      { value: { layer: [], lacking: [{ from: ['m1'] }] } },
    ])
    unread.drb.state.failing = false
    expect(await adoptWorkspace(unread.ports, WHO, unread.atDrb, 'run-1')).toBe(GAVE_NOTHING)
    expect(await adoptWorkspace(unread.ports, WHO, unread.atDrb, 'run-2')).toBeNull()
    expect(unread.adopted.length).toBe(1)
    const odd = await drbWorld([{ key: 'k', source: { kind: 'printer' } }])
    expect(await adoptWorkspace(odd.ports, WHO, odd.atDrb, 'run-1')).toBe(
      'the source k is of no kind this layer knows',
    )
    const absent = await drbWorld([])
    const none = { ...absent.ports, drb: () => undefined }
    expect(await adoptWorkspace(none, WHO, absent.atDrb, 'run-1')).toBe('the DRB service is absent')
    const down = await drbWorld([source(WORKSPACE, 'wsi_1')])
    const failing = world(
      async () => succeed(down.atDrb),
      async () => ({ kind: 'unavailable', diagnostic: 'd' }),
    )
    expect(
      await adoptWorkspace({ ...failing.ports, drb: down.ports.drb }, WHO, down.atDrb, 'run-1'),
    ).toBe('these gave nothing: workspace:wsi_1 (its sources could not be read)')
    const taken = await drbWorld([])
    const other = await taken.drb.make(WHO, [asset])
    await taken.drb
      .services()
      .selection.adopt(taken.drb.asker(WHO), other, selectionKey('run-1', '0'))
    expect(await adoptWorkspace(taken.ports, WHO, taken.atDrb, 'run-1')).toBe(
      'the DRB refused the adoption: this key recorded what another DRB gave',
    )
  })

  it('records nothing for a DRB not in use, and leaves a session at a workspace or at none to the workspace', async () => {
    const w = await drbWorld([asset])
    const basis = await w.drb.services().close.impact(w.drb.asker(WHO), w.id, 'release')
    if (basis.kind !== 'done') throw new Error(basis.kind)
    const person = { kind: 'person', principal: 'p1' } as const
    await w.drb.services().close.release(w.drb.asker(WHO), person, w.id, basis.value.basis)
    expect(await adoptWorkspace(w.ports, WHO, w.atDrb, 'run-1')).toBeNull()
    expect(await w.recorded('run-1')).toEqual({ kind: 'done', value: null })
    const asked = w.drb.state.asked
    expect(await adoptWorkspace(w.ports, WHO, snapshot(), 'run-2')).toBeNull()
    const none = snapshot({ creation: { workspace: null } })
    expect(await adoptWorkspace(w.ports, WHO, none, 'run-3')).toBeNull()
    expect([w.drb.state.asked, w.adopted.length, await w.recorded('run-2')]).toEqual([
      asked,
      1,
      { kind: 'done', value: null },
    ])
  })
})
