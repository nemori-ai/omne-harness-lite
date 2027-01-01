import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  capabilityId,
  collectCandidates,
  evaluate,
  heldLayerSource,
  refusal,
  scopeOfLayer,
  type AssetLayerSource,
  type BodyContract,
  type CategoryView,
  type HeldItem,
  type JsonValue,
  type PackageLayout,
} from '@omne-harness/assets'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import { createGovernance, createManagementTypes, createSources } from '@omne-harness/workspace'
import {
  createMemoryStore,
  fakeAccess,
  fakeAuthority,
  fakeMinting,
  fakeWorld,
} from '@omne-harness/workspace/testing'
import { operationId, type OperationId } from '@omne-harness/workspace-contract'
import { localSourceFiles } from '@omne-harness/workspace-filesystem'
import { assetDigests, layoutsOf } from '@omne-harness/workspace-asset-source'
import {
  workspaceLayer,
  type AssetLayers,
  type WorkspaceLayerPorts,
} from '../../../src/rows/tenant-assets/layers.ts'
import {
  memberKey,
  membersOf,
  selectionKey,
  type SelectedMember,
} from '../../../src/rows/tenant-assets/selected-turns.ts'
import type { TurnScope } from '../../../src/rows/tenant-assets/turn.ts'
import { drbOverMemory, type Given } from './drb-support.ts'

const ALICE = fakeAccess(1)
const BOB = fakeAccess(2)
const textOf = (who: typeof ALICE) => {
  const encoded = tenantCodec.encode(who.tenant)
  if (!encoded.ok) throw new Error('tenant')
  return encoded.value
}
const TENANT = textOf(ALICE)
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const said = (value: JsonValue | undefined) =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === 'text')?.value : undefined

/** A directory category made up for this test: what is under test is blind to the category. */
const gadgetLayout: PackageLayout = {
  namespace: 'gadgets',
  limits: { files: 8, fileBytes: 1024, totalBytes: 4096 },
  async inspect(pkg) {
    const manifest = await pkg.manifest()
    if (!('ok' in manifest))
      return { failure: { kind: 'source-failed', failure: manifest.failure } }
    const main = manifest.ok.entries.find(entry => entry.path === 'GADGET.md')
    if (main === undefined) return { failure: { kind: 'invalid-package', reason: 'no GADGET.md' } }
    const read = await pkg.open(main.path, main.digest)
    if (!('ok' in read)) return { failure: { kind: 'source-failed', failure: read.failure } }
    const [first, ...rest] = text(read.ok).split('\n')
    return {
      ok: {
        kind: 'object',
        entries: [
          { key: 'name', value: { kind: 'string', value: first?.replace('name: ', '') ?? '' } },
          { key: 'text', value: { kind: 'string', value: rest.join('\n') } },
        ],
      },
    }
  },
}
const gadget: BodyContract = {
  category: 'gadget',
  schema: { kind: 'null' } as JsonValue,
  judge(read, context) {
    const tree = read as JsonValue
    const name =
      tree.kind === 'object' ? tree.entries.find(e => e.key === 'name')?.value : undefined
    const value = name?.kind === 'string' ? name.value : undefined
    return context?.capabilityName !== undefined && value !== context.capabilityName
      ? refusal('name-mismatch')
      : { ok: true }
  },
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
  layout: gadgetLayout,
}
const made = capabilityId('gadget', 'lamp')
if (!made.ok) throw new Error('capability')
const lamp = made.id

const op = (name: string) => operationId(name) as OperationId
const workspaceText = (workspace: Parameters<typeof workspaceCodec.encode>[0]) => {
  const encoded = workspaceCodec.encode(workspace)
  if (!encoded.ok) throw new Error('workspace')
  return encoded.value
}
const workspaceName = (text: string) => {
  const parsed = workspaceCodec.parse(text)
  if (!parsed.ok) throw new Error('workspace')
  return parsed.value
}

/** The DRB a turn names when what it adopted is already recorded: which one it is does not matter then. */
const SOME_DRB = 'drb_99999999'
const inDrb = (key: string, drb = SOME_DRB, revision = '1'): TurnScope => ({
  key,
  selected: { kind: 'drb', drb, revision },
})
const inNone = (key: string): TurnScope => ({ key, selected: { kind: 'none' } })
const alone = (key: string, member: SelectedMember): TurnScope => {
  if (member.kind !== 'workspace') throw new Error('member')
  const { workspace, instance } = member
  return { key, selected: { kind: 'workspace', workspace, instance } }
}

const categoriesOf = (contracts: readonly BodyContract[]): CategoryView => ({
  list: () => contracts.map(each => ({ category: each.category }) as never),
  lookup: category => contracts.find(each => each.category === category),
  describe: () => undefined,
  atPoint: () => undefined,
  effectOf: () => undefined,
  portraitOf: () => undefined,
  elsewhereOf: () => undefined,
})

const givenOf = (member: SelectedMember): Given =>
  member.kind === 'asset'
    ? { key: member.key, source: { kind: 'asset', asset: member.asset } }
    : {
        key: member.key,
        source: {
          kind: 'workspace',
          workspace: workspaceText(member.workspace),
          instance: member.instance,
        },
      }

async function world() {
  const things = fakeWorld()
  const types = createManagementTypes()
  types.contribute(things.type('plain'))
  const store = createMemoryStore()
  const deps = { authority: fakeAuthority(), store, types, minting: fakeMinting(), node: 'node-1' }
  const sources = createSources({ ...deps, files: localSourceFiles, digests: assetDigests })
  const governance = createGovernance(deps)
  const project = async (name: string) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), `selected-layer-${name}-`)))
    things.put(root, { kinds: ['plain'] })
    const made = await governance.register(ALICE, { operation: op(name), address: root })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    const write = (path: string, content: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    const member: SelectedMember = {
      kind: 'workspace',
      key: `workspace:${workspaceText(made.value.workspace)}:${made.value.instance}`,
      workspace: made.value.workspace,
      instance: made.value.instance,
    }
    return { write, member }
  }
  const drb = drbOverMemory()
  const ports: WorkspaceLayerPorts = {
    sources: () => sources,
    contractOf: category => (category === 'gadget' ? gadget : undefined),
    drb: () => drb.services(),
    categories: () => categoriesOf([gadget]),
  }
  /** What a run start does for a DRB whose members give these sources: the DRB records them under the turn's key, each workspace is adopted under its own. */
  const adopt = async (key: string, members: readonly SelectedMember[], who = ALICE) => {
    const id = await drb.make(who, members.map(givenOf))
    const answer = await drb.services().selection.adopt(drb.asker(who), id, selectionKey(key, '1'))
    if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
    for (const member of members)
      if (member.kind === 'workspace')
        await sources.adopt(who, {
          workspace: member.workspace,
          instance: member.instance,
          key: memberKey(key, member.key),
          layouts: layoutsOf([gadget]),
        })
  }
  return { project, ports, adopt, drb, sources, governance }
}

const item = (asset: string, over: Partial<HeldItem> = {}): HeldItem => ({
  asset,
  version: `${asset}@1`,
  disabled: false,
  immutable: false,
  replaceLocked: false,
  ...over,
})

/** The tenant layer as the held entries give it, and bodies that tell which asset was read. */
function held(items: readonly HeldItem[]): AssetLayers {
  const tenant = TENANT
  const source: AssetLayerSource = heldLayerSource({
    layer: 'tenant',
    tenant,
    read: () => ({
      kind: 'read',
      entries: items.map(each => ({ scope: scopeOfLayer('tenant', tenant), item: each })),
    }),
    list: async () => ({ layer: 'tenant', state: 'not-applicable' }),
  })
  return {
    sources: [source],
    body: async candidate => ({ kind: 'string', value: `held ${candidate.asset}` }),
    readerOf: () => {
      throw new Error('not read in this test')
    },
  }
}

async function winner(layers: AssetLayers, below: AssetLayers) {
  const inputs = await collectCandidates([...below.sources, ...layers.sources], lamp)
  const won = evaluate({ layers: inputs, eligible: () => 'yes' })
  if (won.kind !== 'winner') return won.kind
  const read = await layers.body(won.candidate)
  return `${won.layer} ${won.candidate.asset} ${JSON.stringify(said(read) ?? read)}`
}

const asset = (ref: string): SelectedMember => ({ kind: 'asset', key: `asset:${ref}`, asset: ref })

describe('the selected-resource layer of a turn whose session selected a DRB (C203)', () => {
  it('takes the same-named package of the member that comes first, and the other once the order is swapped', async () => {
    const w = await world()
    const [a, b] = [await w.project('a'), await w.project('b')]
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    b.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom b')
    await w.adopt('run-1', [a.member, b.member])
    await w.adopt('run-2', [b.member, a.member])
    const below = held([])
    const first = workspaceLayer(w.ports, ALICE, inDrb('run-1'), below)
    const second = workspaceLayer(w.ports, ALICE, inDrb('run-2'), below)
    const refOf = (member: SelectedMember) =>
      `workspace/${encodeURIComponent(member.key)}/shared/gadget/lamp`
    expect(await winner(first, below)).toBe(
      `workspace ${refOf(a.member)} {"kind":"string","value":"from a"}`,
    )
    expect(await winner(second, below)).toBe(
      `workspace ${refOf(b.member)} {"kind":"string","value":"from b"}`,
    )
    const listed = await first.sources[0]!.list({ category: 'gadget', after: null, limit: 1 })
    expect(listed).toEqual({
      layer: 'workspace',
      state: 'read',
      page: {
        items: [expect.objectContaining({ asset: refOf(a.member) })],
        next: refOf(a.member),
        completeness: 'complete',
      },
    })
    const rest = await first.sources[0]!.list({
      category: 'gadget',
      after: refOf(a.member),
      limit: 5,
    })
    expect('page' in rest && rest.page.items.map(each => each.asset)).toEqual([refOf(b.member)])
  })

  it('filters each workspace by its own rules: one left out there does not hide a later one', async () => {
    const w = await world()
    const [a, b] = [await w.project('a'), await w.project('b')]
    a.write('.omne.local/gadgets/lamp/GADGET.md', 'name: torch\nmisnamed')
    b.write('.omne.local/gadgets/lamp/GADGET.md', 'name: lamp\nb local')
    b.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nb shared')
    await w.adopt('run-1', [a.member, b.member])
    const below = held([])
    const layer = workspaceLayer(w.ports, ALICE, inDrb('run-1'), below)
    const read = await layer.sources[0]!.candidates(lamp)
    expect(read.state === 'read' && read.candidates.map(each => each.asset)).toEqual([
      `workspace/${encodeURIComponent(b.member.key)}/local/gadget/lamp`,
      `workspace/${encodeURIComponent(b.member.key)}/shared/gadget/lamp`,
    ])
  })

  it('reads nothing from a workspace the tenant is no longer let into, and still reads the others', async () => {
    const w = await world()
    const [a, b] = [await w.project('a'), await w.project('b')]
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    b.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom b')
    for (const { member } of [a, b]) {
      if (member.kind !== 'workspace') throw new Error('member')
      const target = { workspace: member.workspace, target: BOB.tenant }
      await w.governance.grantParticipation(ALICE, {
        operation: op(`grant-${member.key}`),
        ...target,
      })
    }
    await w.adopt('run-1', [a.member, b.member], BOB)
    if (a.member.kind !== 'workspace') throw new Error('member')
    const target = { workspace: a.member.workspace, target: BOB.tenant }
    expect((await w.governance.remove(ALICE, { operation: op('remove-a'), ...target })).kind).toBe(
      'done',
    )
    const below = held([])
    const layer = workspaceLayer(w.ports, BOB, inDrb('run-1'), below)
    expect(await winner(layer, below)).toBe(
      `workspace workspace/${encodeURIComponent(b.member.key)}/shared/gadget/lamp {"kind":"string","value":"from b"}`,
    )
  })

  it('gives an asset member at its place, as the layer holding it has it: disabled stays out, a lock above still holds', async () => {
    const w = await world()
    const a = await w.project('a')
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    await w.adopt('run-1', [asset('tenant/lamp-pro'), a.member])
    await w.adopt('run-2', [asset('tenant/lamp-off'), a.member])
    await w.adopt('run-3', [a.member, asset('tenant/lamp-pro')])
    const below = held([item('tenant/lamp-pro'), item('tenant/lamp-off', { disabled: true })])
    const layerOf = (key: string, under = below) =>
      workspaceLayer(w.ports, ALICE, inDrb(key), under)
    expect(await winner(layerOf('run-1'), below)).toBe(
      'workspace tenant/lamp-pro {"kind":"string","value":"held tenant/lamp-pro"}',
    )
    const fromA = `workspace/${encodeURIComponent(a.member.key)}/shared/gadget/lamp`
    expect(await winner(layerOf('run-2'), below)).toBe(
      `workspace ${fromA} {"kind":"string","value":"from a"}`,
    )
    expect(await winner(layerOf('run-3'), below)).toBe(
      `workspace ${fromA} {"kind":"string","value":"from a"}`,
    )
    const locked = held([item('tenant/lamp-pro', { replaceLocked: true })])
    expect(await winner(layerOf('run-3', locked), locked)).toBe(
      'workspace tenant/lamp-pro {"kind":"string","value":"held tenant/lamp-pro"}',
    )
    const off = held([item('tenant/lamp-off', { disabled: true })])
    await w.adopt('run-4', [asset('tenant/lamp-off')])
    expect(await winner(layerOf('run-4', off), off)).toBe('none')
  })

  it('keeps what the turn adopted across a restart, and reads as not applicable for a turn that adopted nothing', async () => {
    const w = await world()
    const a = await w.project('a')
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    await w.adopt('run-1', [a.member])
    const below = held([])
    const before = await winner(workspaceLayer(w.ports, ALICE, inDrb('run-1'), below), below)
    w.drb.reopen()
    expect(await winner(workspaceLayer(w.ports, ALICE, inDrb('run-1'), below), below)).toBe(before)
    expect(before).toContain('from a')
    const at = (key: string, drb: string | null = SOME_DRB, ports = w.ports) =>
      workspaceLayer(
        ports,
        ALICE,
        drb === null ? inNone(key) : inDrb(key, drb),
        below,
      ).sources[0]!.candidates(lamp)
    expect(await at('run-2', null)).toEqual({ layer: 'workspace', state: 'not-applicable' })
    const { workspace, instance } = a.member as Extract<SelectedMember, { kind: 'workspace' }>
    await w.sources.adopt(ALICE, {
      workspace,
      instance,
      key: 'run-3',
      layouts: layoutsOf([gadget]),
    })
    const source = workspaceLayer(w.ports, ALICE, alone('run-3', a.member), below).sources[0]!
    expect((await source.candidates(lamp)).state).toBe('read')
  })

  it('reads as unavailable, not as empty, when what the DRB recorded cannot be read or does not hold', async () => {
    const w = await world()
    const below = held([])
    const a = await w.project('a')
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    await w.adopt('run-1', [a.member])
    const at = (key: string, drb: string | null = SOME_DRB, ports = w.ports) =>
      workspaceLayer(
        ports,
        ALICE,
        drb === null ? inNone(key) : inDrb(key, drb),
        below,
      ).sources[0]!.candidates(lamp)
    const absent = { ...w.ports, drb: () => undefined }
    expect(await at('run-1', SOME_DRB, absent)).toEqual({
      layer: 'workspace',
      state: 'unavailable',
    })
    expect(await at('run-1', null, absent)).toEqual({
      layer: 'workspace',
      state: 'not-applicable',
    })
    w.drb.store.unreadable(true)
    expect(await at('run-1')).toEqual({ layer: 'workspace', state: 'unavailable' })
    w.drb.store.unreadable(false)
    const odd = await w.drb.make(ALICE, [{ key: 'k', source: { kind: 'printer' } }])
    await w.drb.services().selection.adopt(w.drb.asker(ALICE), odd, selectionKey('run-2', '1'))
    expect(await at('run-2')).toEqual({ layer: 'workspace', state: 'unavailable' })
  })

  it('leaves out a member whose sources could not be read when the turn adopted, keeps the others, and lists as partial', async () => {
    const w = await world()
    const [a, b] = [await w.project('a'), await w.project('b')]
    for (const each of [a, b]) each.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nsame')
    const id = await w.drb.make(ALICE, [givenOf(a.member), givenOf(b.member)])
    await w.drb.services().selection.adopt(w.drb.asker(ALICE), id, selectionKey('run-1', '1'))
    const { workspace, instance, key } = b.member as Extract<SelectedMember, { kind: 'workspace' }>
    const layouts = layoutsOf([gadget])
    await w.sources.adopt(ALICE, { workspace, instance, key: memberKey('run-1', key), layouts })
    const below = held([])
    const source = workspaceLayer(w.ports, ALICE, inDrb('run-1'), below).sources[0]!
    const ofB = `workspace/${encodeURIComponent(key)}/shared/gadget/lamp`
    expect(await source.candidates(lamp)).toMatchObject({
      state: 'read',
      candidates: [{ asset: ofB }],
      lacking: true,
    })
    const other = capabilityId('gadget', 'no-such')
    if (!other.ok) throw new Error('fixture: capability')
    const none = await source.candidates(other.id)
    expect(evaluate({ layers: [none], eligible: () => 'yes' })).toMatchObject({
      kind: 'none',
      lacking: true,
    })
    expect(await source.list({ category: 'gadget', after: null, limit: 5 })).toMatchObject({
      state: 'read',
      page: { items: [{ asset: ofB }], completeness: 'partial' },
    })
  })
})

describe('a turn whose DRB could not record at the start of its run', () => {
  async function failedAtStart() {
    const w = await world()
    const a = await w.project('a')
    a.write('.omne/gadgets/lamp/GADGET.md', 'name: lamp\nfrom a')
    const id = await w.drb.make(ALICE, [givenOf(a.member)])
    w.drb.store.unreadable(true)
    const atStart = await w.drb
      .services()
      .selection.adopt(w.drb.asker(ALICE), id, selectionKey('run-1', '1'))
    expect(atStart.kind).toBe('basis-unavailable')
    w.drb.store.unreadable(false)
    const below = held([])
    const source = () => workspaceLayer(w.ports, ALICE, inDrb('run-1', id), below).sources[0]!
    const read = () => source().candidates(lamp)
    const recorded = () =>
      w.drb.services().selection.adopted(w.drb.asker(ALICE), selectionKey('run-1', '1'))
    return { w, a, id, source, read, recorded }
  }

  it('adopts it when the layer is read and the members answer now, and then reads the record without asking them', async () => {
    const t = await failedAtStart()
    const first = await t.read()
    expect(first.state === 'read' && first.candidates.map(each => each.asset)).toEqual([
      `workspace/${encodeURIComponent(t.a.member.key)}/shared/gadget/lamp`,
    ])
    expect((await t.recorded()).kind === 'done' && (await t.recorded())).toMatchObject({
      value: { state: 'usable' },
    })
    const asked = t.w.drb.state.asked
    expect(await t.read()).toEqual(first)
    expect(t.w.drb.state.asked).toBe(asked)
  })

  it('records without a member that does not answer, and lists as partial for the rest of the turn', async () => {
    const t = await failedAtStart()
    t.w.drb.state.failing = true
    expect(await t.read()).toEqual({
      layer: 'workspace',
      state: 'read',
      candidates: [],
      lacking: true,
    })
    expect(await t.source().list({ category: 'gadget', after: null, limit: 5 })).toMatchObject({
      state: 'read',
      page: { items: [], completeness: 'partial' },
    })
    expect(await t.recorded()).toMatchObject({ value: { lacking: [{ from: ['m1'] }] } })
  })

  it('reads as not applicable once the DRB is released', async () => {
    const t = await failedAtStart()
    const asker = t.w.drb.asker(ALICE)
    const impact = await t.w.drb.services().close.impact(asker, t.id, 'release')
    if (impact.kind !== 'done') throw new Error(impact.kind)
    const person = { kind: 'person', principal: 'p1' } as const
    await t.w.drb.services().close.release(asker, person, t.id, impact.value.basis)
    expect(await t.read()).toEqual({ layer: 'workspace', state: 'not-applicable' })
  })
})

describe('a selection that changes in the middle of a run', () => {
  async function library() {
    const w = await world()
    const [a, b] = [await w.project('a'), await w.project('b')]
    const write = (each: typeof a, words: string) =>
      each.write('.omne/gadgets/lamp/GADGET.md', `name: lamp\n${words}`)
    write(a, 'from a')
    write(b, 'from b')
    const below = held([])
    const layerAt = (scope: TurnScope) => workspaceLayer(w.ports, ALICE, scope, below)
    const won = (scope: TurnScope) => winner(layerAt(scope), below)
    const drb = async (...members: readonly SelectedMember[]) =>
      w.drb.make(ALICE, members.map(givenOf))
    return { w, a, b, write, below, layerAt, won, drb }
  }

  it('reads a workspace selected later as it is then, and not again the one the run began with', async () => {
    const t = await library()
    expect(await t.won(alone('run-1', t.a.member))).toContain('from a')
    t.write(t.a, 'changed a')
    t.write(t.b, 'changed b')
    expect(await t.won(alone('run-1', t.b.member))).toContain('changed b')
    const both = await t.drb(t.a.member, t.b.member)
    // What the run read of it is not there while its file is another: it is not read anew.
    expect(await t.won(inDrb('run-1', both))).toBe('unavailable')
    t.write(t.a, 'from a')
    expect(await t.won(inDrb('run-1', both))).toContain('from a')
    expect(await t.won(alone('run-1', t.a.member))).toContain('from a')
  })

  it('takes what the DRB gives at each state of the selection, and the same again for the same state', async () => {
    const t = await library()
    const first = await t.drb(t.a.member)
    const second = await t.drb(t.b.member, t.a.member)
    expect(await t.won(inDrb('run-1', first, '1'))).toContain('from a')
    t.write(t.a, 'changed a')
    expect(await t.won(inDrb('run-1', second, '2'))).toBe('unavailable')
    t.write(t.a, 'from a')
    t.w.drb.reopen()
    expect(await t.won(inDrb('run-1', second, '2'))).toContain('from b')
    expect(await t.won(inDrb('run-1', first, '3'))).toContain('from a')
  })

  it('reads a file once for one layer, however often it is asked, and again for the next one', async () => {
    const t = await library()
    const both = inDrb('run-1', await t.drb(t.a.member, t.b.member))
    const opened: string[] = []
    const { sources } = t.w
    const counting = {
      ...sources,
      open: (...given: Parameters<typeof sources.open>) => {
        opened.push(given[1].at.path)
        return sources.open(...given)
      },
    }
    const ports = { ...t.w.ports, sources: () => counting }
    for (const after of [2, 4]) {
      const layer = workspaceLayer(ports, ALICE, both, t.below)
      const source = layer.sources[0]!
      await source.list({ category: 'gadget', after: null, limit: 5 })
      const read = await source.candidates(lamp)
      for (const each of read.state === 'read' ? read.candidates : []) await layer.body(each)
      expect(opened).toHaveLength(after)
    }
  })

  it('gives nothing once nothing is selected, and still reads the exact version a call was made with', async () => {
    const t = await library()
    const scope = alone('run-1', t.a.member)
    const read = await t.layerAt(scope).sources[0]!.candidates(lamp)
    const mine = read.state === 'read' ? read.candidates[0]! : undefined
    const both = inDrb('run-1', await t.drb(t.a.member, t.b.member))
    const beside = await t.layerAt(both).sources[0]!.candidates(lamp)
    const theirs = beside.state === 'read' ? beside.candidates : []
    expect(theirs).toHaveLength(2)
    expect(await t.won(inNone('run-1'))).toBe('none')
    for (const candidate of [mine!, ...theirs])
      expect(said(await t.layerAt(inNone('run-1')).body(candidate))).toBeDefined()
    expect(said(await t.layerAt(inNone('run-2')).body(mine!))).toBeUndefined()
  })
})

describe('the members a DRB gave', () => {
  it('are known by kind, in their order; one of no known kind makes the whole not known', () => {
    const workspace = {
      kind: 'workspace',
      workspace: 'wsp_abcdefghjkmnpqrstvwxyz2345',
      instance: 'i',
    }
    expect(
      membersOf([
        { key: 'asset:x', source: { kind: 'asset', asset: 'x' } },
        { key: 'workspace:w', source: workspace },
      ]),
    ).toEqual([
      { kind: 'asset', key: 'asset:x', asset: 'x' },
      {
        kind: 'workspace',
        key: 'workspace:w',
        workspace: workspaceName(workspace.workspace),
        instance: 'i',
      },
    ])
    for (const source of [{ kind: 'printer' }, { kind: 'workspace', workspace: 'nope' }, 'x'])
      expect(membersOf([{ key: 'k', source }])).toBe('the source k is of no kind this layer knows')
  })
})
