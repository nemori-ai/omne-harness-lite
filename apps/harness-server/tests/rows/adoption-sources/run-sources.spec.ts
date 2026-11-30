import { describe, expect, it } from 'vitest'
import type { BodyContract, CategoryView } from '@omne-harness/assets'
import {
  access,
  accountCodec,
  organizationCodec,
  tenant,
  tenantCodec,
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
import type { DrbServices } from '@omne-harness/drb-contract'
import {
  adoptRunSources,
  adoptWorkspace,
  type RunSourcesPorts,
} from '../../../src/rows/adoption-sources/run-sources.ts'
import { createSelectedTurns } from '../../../src/rows/tenant-assets/selected-turns.ts'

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
    turns: createSelectedTurns(),
    report: reason => void reported.push(reason),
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

describe('adopting the sources a DRB gives when a run starts', () => {
  const DRB = 'drb_0123456789' as const
  const atDrb = snapshot({
    creation: { workspace: null, drb: { drb: DRB, basis: 'b' } },
  })
  const OTHER = testingWorkspace('wsp_bcdefghjkmnpqrstvwxyz23456')
  const source = (workspace: typeof WORKSPACE, instance: string) => ({
    key: `workspace:${instance}`,
    source: { kind: 'workspace', workspace: workspaceText(workspace), instance },
    from: [],
  })
  const usable = (layer: readonly unknown[], revision = 3, unread: readonly unknown[] = []) =>
    ({
      kind: 'done',
      value: { state: 'usable', revision, roots: [], layer, unread },
    }) as unknown as Awaited<ReturnType<DrbServices['selection']['of']>>

  function drbWorld(answers: (() => Promise<unknown>)[]) {
    const w = world(async () => succeed(atDrb))
    const asked: unknown[] = []
    const selection = {
      of: async (asker: unknown, id: unknown) => {
        asked.push({ asker, id })
        const next = answers.shift()
        if (next === undefined) throw new Error('asked once too often')
        return next() as never
      },
    }
    const ports: RunSourcesPorts = { ...w.ports, drb: () => ({ selection }) }
    const tenant = tenantCodec.encode(WHO.tenant)
    if (!tenant.ok) throw new Error('tenant')
    const recall = (key: string) => ports.turns.recall(tenant.value, key)
    return { ...w, ports, asked, recall }
  }

  it('asks the DRB once a turn, adopts each workspace it gives under its own key, and keeps the order and the revision', async () => {
    const one = source(WORKSPACE, 'wsi_1')
    const two = source(OTHER, 'wsi_2')
    const asset = { key: 'asset:tenant/x', source: { kind: 'asset', asset: 'tenant/x' }, from: [] }
    const w = drbWorld([async () => usable([two, asset, one]), async () => usable([one], 4)])
    expect(await adoptWorkspace(w.ports, WHO, atDrb, 'run-1')).toBeNull()
    expect(await adoptWorkspace(w.ports, WHO, atDrb, 'run-1')).toBeNull()
    expect(w.asked).toEqual([
      { asker: { tenant: expect.any(String), principal: 'caller' }, id: DRB },
    ])
    expect(w.adopted.map(each => (each as { input: { key: string } }).input.key)).toEqual([
      'run-1\nworkspace:wsi_2',
      'run-1\nworkspace:wsi_1',
    ])
    expect(w.recall('run-1')).toEqual({
      state: 'adopted',
      drb: DRB,
      revision: 3,
      members: [
        { kind: 'workspace', key: 'workspace:wsi_2', workspace: OTHER, instance: 'wsi_2' },
        { kind: 'asset', key: 'asset:tenant/x', asset: 'tenant/x' },
        { kind: 'workspace', key: 'workspace:wsi_1', workspace: WORKSPACE, instance: 'wsi_1' },
      ],
    })
    expect(await adoptWorkspace(w.ports, WHO, atDrb, 'run-2')).toBeNull()
    expect(w.recall('run-2')).toMatchObject({ state: 'adopted', revision: 4 })
    expect(w.recall('run-1')).toMatchObject({ state: 'adopted', revision: 3 })
  })

  it('records a DRB not in use as not applicable, and every answer it cannot read as unreadable', async () => {
    const cases = [
      [
        async () => ({ kind: 'done', value: { state: 'unusable', reason: 'released' } }),
        'not-applicable',
        null,
      ],
      [
        async () => ({ kind: 'basis-unavailable', reason: 'x' }),
        'unreadable',
        'the DRB selection answered basis-unavailable',
      ],
      [async () => ({ kind: 'unknown' }), 'unreadable', 'the DRB selection answered unknown'],
      [
        async () => usable([source(WORKSPACE, 'wsi_1')], 1, [['m']]),
        'unreadable',
        'some members of the DRB cannot be read now',
      ],
      [
        async () => usable([{ key: 'k', source: { kind: 'printer' }, from: [] }]),
        'unreadable',
        'the source k is of no kind this layer knows',
      ],
      [
        async () => {
          throw new Error('gone')
        },
        'unreadable',
        'asking the DRB threw: Error: gone',
      ],
    ] as const
    for (const [answer, state, reported] of cases) {
      const w = drbWorld([answer])
      expect(await adoptWorkspace(w.ports, WHO, atDrb, 'run-1')).toBe(reported)
      expect(w.recall('run-1')?.state).toBe(state)
      expect(w.adopted).toEqual([])
    }
    const absent = drbWorld([])
    const none = { ...absent.ports, drb: () => undefined }
    expect(await adoptWorkspace(none, WHO, atDrb, 'run-1')).toBe('the DRB service is absent')
    const failing = drbWorld([async () => usable([source(WORKSPACE, 'wsi_1')])])
    const down = world(
      async () => succeed(atDrb),
      async () => ({ kind: 'unavailable', diagnostic: 'd' }),
    )
    const ports = { ...down.ports, drb: failing.ports.drb, turns: failing.ports.turns }
    expect(await adoptWorkspace(ports, WHO, atDrb, 'run-1')).toBe(
      'the workspace sources of workspace:wsi_1 answered unavailable',
    )
    expect(failing.recall('run-1')?.state).toBe('unreadable')
  })

  it('leaves a session at a workspace or at none as it was: the DRB is not asked', async () => {
    const w = drbWorld([])
    expect(await adoptWorkspace(w.ports, WHO, snapshot(), 'run-1')).toBeNull()
    expect(
      await adoptWorkspace(w.ports, WHO, snapshot({ creation: { workspace: null } }), 'run-2'),
    ).toBeNull()
    expect([w.asked, w.recall('run-1'), w.recall('run-2'), w.adopted.length]).toEqual([
      [],
      undefined,
      undefined,
      1,
    ])
  })
})
