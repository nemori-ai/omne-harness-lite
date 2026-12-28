// The gates a person allows together: which ones ask, and how they are set one after another on one shared revision.
import { describe, expect, it } from 'vitest'
import type { AssetsProtocol, SettingView } from '@omne-harness/assets-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { readTenantText } from '@omne-harness/public-contract'
import { createGovernance } from '../src/model/governance.ts'
import { assetOwner, ordinaryView, permissionView } from './fixtures/views.ts'

const TENANT = readTenantText(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)!
const OWNER = assetOwner('plugin', 'av')
const GATES = ['invoke', 'read', 'rights']
const text = (value: string) => ({ kind: 'string', value }) as const

/** The same gate while its plugin is disabled: an ordinary value that reads as a permission once adopted. */
function unadopted(item: string, pick: string, takes: readonly string[]): SettingView {
  const raw = {
    kind: 'object',
    entries: [
      { key: 'allowedSet', value: { kind: 'null' } },
      { key: 'pick', value: text(pick) },
    ],
  } as const
  const form = {
    kind: 'object',
    entries: [{ key: 'enum', value: { kind: 'array', items: takes.map(text) } }],
  } as const
  const nullForm = { kind: 'object', entries: [{ key: 'type', value: text('null') }] } as const
  const picks = {
    kind: 'object',
    entries: [{ key: 'anyOf', value: { kind: 'array', items: [form, nullForm] } }],
  } as const
  const properties = {
    kind: 'object',
    entries: [
      { key: 'allowedSet', value: { kind: 'null' } },
      { key: 'pick', value: picks },
    ],
  } as const
  const base = ordinaryView()
  if (base.kind !== 'ordinary') throw new Error('not ordinary')
  return {
    ...base,
    owner: OWNER,
    item,
    declaration: { ...base.declaration, title: `关口 ${item}` },
    valueSchema: { kind: 'object', entries: [{ key: 'properties', value: properties }] },
    effective: { value: { kind: 'set', value: raw }, source: 'default' },
    editable: { kind: 'yes' },
  }
}

type Overrides = Parameters<typeof permissionView>[0]

/** A server that holds one plugin whose settings share one revision, as the real one does. */
function served(options: {
  enabled: boolean
  gates?: Readonly<Record<string, Overrides>>
  fixed?: string
  /** A gate nobody is asked at: allowed beforehand or not at all. */
  leave?: string
  /** That gate as the server reads it once the person, or the organization, took it back. */
  takenBackBy?: 'tenant' | 'organization'
}) {
  let { enabled } = options
  let revision = 1
  let adopted = options.enabled
  let refusesEnable = false
  let settling = 0
  const picks = new Map(GATES.map(item => [item, item === options.leave ? 'deny' : 'ask']))
  const writes: string[] = []
  const interfere: (() => void)[] = []
  const viewOf = (item: string): SettingView =>
    adopted
      ? permissionView({
          owner: OWNER,
          item,
          revision: String(revision),
          declaration: { ...permissionView().declaration, title: `关口 ${item}` },
          effective: { kind: 'value', value: picks.get(item)!, source: 'default' },
          ...(item === options.fixed && {
            choices: permissionView().choices.filter(choice => choice.value !== 'auto'),
          }),
          ...(item === options.leave && {
            choices: permissionView().choices.filter(choice => choice.value !== 'ask'),
            ...(options.takenBackBy !== undefined &&
              picks.get(item) === 'deny' && {
                effective: { kind: 'prohibited', by: options.takenBackBy },
              }),
          }),
          ...options.gates?.[item],
        })
      : unadopted(
          item,
          picks.get(item)!,
          item === options.fixed
            ? ['deny', 'ask']
            : item === options.leave
              ? ['deny', 'auto']
              : ['deny', 'ask', 'auto'],
        )
  const answers: Readonly<Record<string, (body: never) => unknown>> = {
    'list-settings': () => ({
      outcome: 'succeeded',
      body: { items: GATES.map(viewOf), next: null, completeness: 'complete' },
    }),
    'list-assets': () => ({
      outcome: 'succeeded',
      body: {
        items: [
          {
            category: 'plugin',
            name: 'av',
            version: 'sha256:00',
            selection: 'follow',
            enabled,
            holding: 'held-av',
            origin: 'customized',
            summary: null,
          },
        ],
        next: null,
        completeness: 'complete',
      },
    }),
    'describe-setting': ({ item }: { item: string }) => ({
      outcome: 'succeeded',
      body: { item: viewOf(item) },
    }),
    'set-asset-enabled': ({ enabled: on }: { enabled: boolean }) => {
      if (refusesEnable) return { outcome: 'denied' }
      enabled = on
      if (!on) adopted = false
      return { outcome: 'succeeded', body: { revision: '1' } }
    },
    'set-setting': ({
      item,
      expectedRevision,
      value,
    }: Readonly<{ item: string; expectedRevision: string; value: { pick: string } }>) => {
      interfere.shift()?.()
      if (!adopted) {
        writes.push(`${item} invalid`)
        return { outcome: 'invalid', body: {} }
      }
      if (settling > 0) {
        settling -= 1
        writes.push(`${item} unsettled`)
        return { outcome: 'basis-unavailable', body: {} }
      }
      if (expectedRevision !== String(revision)) {
        writes.push(`${item} conflict`)
        return { outcome: 'conflict', body: {} }
      }
      revision += 1
      picks.set(item, value.pick)
      writes.push(`${item} ${value.pick}`)
      return { outcome: 'succeeded', body: { revision: String(revision) } }
    },
  }
  const client = new Proxy(
    {},
    {
      get: (_, operation: string) =>
        operation === 'observe'
          ? {}
          : async (body: never) => answers[operation]?.(body) ?? { outcome: 'unavailable' },
    },
  ) as ClientOf<AssetsProtocol>
  const listeners = new Set<() => void>()
  const governance = createGovernance({
    client,
    gateDelaysMs: [1, 1, 1],
    changes: {
      subscribe: (_tenant, listener) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
  })
  const view = governance.open(TENANT, 'plugin')
  const changed = async (): Promise<void> => {
    for (const listener of listeners) listener()
    await settled()
  }
  const settled = async (): Promise<void> => {
    for (let turn = 0; turn < 40; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  }
  const entry = () => {
    const shown = view.getSnapshot()
    if (shown.kind !== 'read' || shown.assets.kind !== 'read') throw new Error('not read')
    return shown.assets.entries[0]!
  }
  const gates = () => entry().asking
  const always = (): readonly string[] => entry().alwaysAsking.map(gate => gate.title)
  const asking = (): readonly string[] => gates().map(gate => gate.title)
  const wanting = () => entry().wanting
  const keys = (): readonly string[] => gates().map(gate => gate.key)
  return {
    view,
    writes,
    interfere: (act: () => void) => interfere.push(act),
    pick: (item: string, pick: string) => void picks.set(item, pick),
    bump: () => void (revision += 1),
    refuseEnable: () => void (refusesEnable = true),
    unsettledFor: (times: number) => void (settling = times),
    changed,
    adopt: async () => {
      adopted = true
      await changed()
    },
    settled,
    asking,
    always,
    wanting,
    keys,
  }
}

describe('the gates of one asset allowed together', () => {
  it('sets every gate that asks, one after another, though they share one revision', async () => {
    const av = served({ enabled: true })
    await av.settled()
    expect(av.asking()).toEqual(['关口 invoke', '关口 read', '关口 rights'])
    av.view.allowGates('av', av.keys())
    await av.settled()
    expect(av.writes).toEqual(['invoke auto', 'read auto', 'rights auto'])
    expect(av.asking()).toEqual([])
  })

  it('leaves alone a gate the person refused, one locked above, and one the organization does not let go unasked', async () => {
    const av = served({
      enabled: true,
      gates: {
        invoke: { effective: { kind: 'value', value: 'deny', source: 'tenant' } },
        read: { editable: { kind: 'no', reason: 'locked' } },
        rights: { bound: ['deny', 'ask'] },
      },
    })
    await av.settled()
    expect(av.asking()).toEqual([])
  })

  it('what is had by leave alone is told apart, before the enable and after it, and is given once settled', async () => {
    const av = served({ enabled: false, leave: 'read' })
    await av.settled()
    expect(av.asking()).toEqual(['关口 invoke', '关口 rights'])
    expect(av.always()).toEqual([])
    const [wanted, ...others] = av.wanting()
    expect(others).toEqual([])
    expect(wanted).toMatchObject({ title: '关口 read', purpose: expect.any(String) })
    av.view.setEnabled('av', true)
    av.view.allowGates('av', [wanted!.key])
    await av.settled()
    await av.adopt()
    await av.settled()
    expect(av.writes.filter(write => write.endsWith(' auto'))).toEqual(['read auto'])
    expect(av.wanting()).toEqual([])
    expect(av.asking()).toEqual(['关口 invoke', '关口 rights'])
  })

  it.each([
    ['tenant', ['read auto'], []],
    ['organization', [], []],
  ] as const)(
    'what is had by leave alone, once taken back by the %s, is given again by the one who may',
    async (takenBackBy, written, left) => {
      const av = served({ enabled: false, leave: 'read', takenBackBy })
      await av.settled()
      const [wanted] = av.wanting()
      av.view.setEnabled('av', true)
      av.view.allowGates('av', [wanted!.key])
      await av.settled()
      await av.adopt()
      await av.settled()
      expect(av.writes.filter(write => write.endsWith(' auto'))).toEqual(written)
      expect(av.wanting()).toEqual(left)
    },
  )

  it('a gate that no one may set not to ask is told apart, before the enable and after it, and is never written', async () => {
    const av = served({ enabled: false, fixed: 'read' })
    await av.settled()
    expect(av.asking()).toEqual(['关口 invoke', '关口 rights'])
    expect(av.always()).toEqual(['关口 read'])
    av.view.setEnabled('av', true)
    av.view.allowGates('av', av.keys())
    await av.settled()
    await av.adopt()
    await av.settled()
    expect(av.always()).toEqual(['关口 read'])
    expect(av.writes.filter(write => write.endsWith(' auto'))).toEqual([
      'invoke auto',
      'rights auto',
    ])
  })

  it('a gate that always asks and that the person refused is in neither list: its calls are refused, not asked', async () => {
    const av = served({ enabled: false, fixed: 'read' })
    av.pick('read', 'deny')
    await av.settled()
    expect([av.asking(), av.always()]).toEqual([['关口 invoke', '关口 rights'], []])
    await av.adopt()
    await av.settled()
    expect(av.always()).toEqual([])
  })

  it('told with the enable, waits until the gates read as permissions, then sets them', async () => {
    const av = served({ enabled: false })
    await av.settled()
    expect(av.asking()).toEqual(['关口 invoke', '关口 read', '关口 rights'])
    const keys = av.keys()
    av.view.setEnabled('av', true)
    av.view.allowGates('av', keys)
    await av.settled()
    expect(av.writes).toEqual([])
    await av.adopt()
    expect(av.writes).toEqual(['invoke auto', 'read auto', 'rights auto'])
  })

  it('disabled and enabled at once, it never writes to the rows read before: they are read again once it is enabled', async () => {
    const av = served({ enabled: true })
    await av.settled()
    const keys = av.keys()
    av.view.setEnabled('av', false)
    await av.settled()
    av.view.setEnabled('av', true)
    av.view.allowGates('av', keys)
    await av.settled()
    expect(av.writes).toEqual([])
    await av.adopt()
    expect(av.writes).toEqual(['invoke auto', 'read auto', 'rights auto'])
  })

  it('tries again later while the server still settles the gates it just took', async () => {
    const av = served({ enabled: true })
    await av.settled()
    av.unsettledFor(2)
    av.view.allowGates('av', av.keys())
    await av.settled()
    await av.settled()
    expect(av.writes).toEqual([
      'invoke unsettled',
      'invoke unsettled',
      'invoke auto',
      'read auto',
      'rights auto',
    ])
  })

  it('sends a gate again when its asset changed meanwhile, and gives it up after its tries', async () => {
    const av = served({ enabled: true })
    await av.settled()
    av.interfere(av.bump)
    av.view.allowGates('av', av.keys())
    await av.settled()
    expect(av.writes).toEqual(['invoke conflict', 'invoke auto', 'read auto', 'rights auto'])

    const busy = served({ enabled: true })
    await busy.settled()
    for (let time = 0; time < 20; time += 1) busy.interfere(busy.bump)
    busy.view.allowGates('av', busy.keys())
    for (let time = 0; time < 4; time += 1) await busy.settled()
    expect(busy.writes).toHaveLength(12)
  })

  it('an enable that was refused takes what was allowed with it: enabled later, it asks', async () => {
    const av = served({ enabled: false })
    await av.settled()
    av.refuseEnable()
    const keys = av.keys()
    av.view.setEnabled('av', true)
    av.view.allowGates('av', keys)
    await av.settled()
    await av.adopt()
    expect(av.writes).toEqual([])
  })
})
