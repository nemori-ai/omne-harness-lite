import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SettingDefinitionsSchema,
  type AssetTarget,
  type SettingDefinitions,
  type SettingsTarget,
} from '@omne-harness/settings'
import {
  previousDeclarations,
  type UnsettledSettings,
} from '../../../src/rows/governance/earlier-declarations.ts'
import {
  settingsSettling,
  type ReleaseSettingsMaintenance,
} from '../../../src/rows/governance/settings-settling.ts'
import { settingsDefinitionRef } from '../../../src/rows/governance/tool-settings-rebase.ts'

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => void vi.useRealTimers())

const GATE = { kind: 'value', value: { pick: 'deny' } } as const
const definitionOf = (version: string, items: readonly string[]): SettingDefinitions =>
  SettingDefinitionsSchema.parse({
    providerId: 'p',
    definitionId: 'd',
    version,
    groups: [{ id: 'g', parentId: null, title: 'G', description: 'G', order: 0 }],
    items: items.map(id => ({
      id,
      groupId: 'g',
      category: id === 'run' ? 'governance' : 'preference',
      presentation: {
        title: id,
        description: id,
        impact: id,
        clear: id,
        adoption: 'next-read',
      },
      valueSchema: { type: 'object' },
      default: { kind: 'absent' },
      merge: 'override',
      sensitivity: 'ordinary',
    })),
  })
const EARLIER = definitionOf('1', ['run', 'limit'])
const NOW = definitionOf('2', ['run', 'limit'])
const targetOf = (holdingRef: string): AssetTarget => ({
  kind: 'asset',
  holdingRef,
  scopeRef: 'tenant-a',
})
const unsettledAt = (target: SettingsTarget, name = 'tool:Shell'): UnsettledSettings => ({
  target,
  name,
  declared: settingsDefinitionRef(NOW),
  stored: {
    definitionRef: settingsDefinitionRef(EARLIER),
    state: {
      revision: 2,
      sources: [
        {
          id: 'tenant',
          values: ['run', 'limit'].map(itemId => ({ itemId, value: GATE, locked: false })),
        },
      ],
    },
  },
})
const SHELL = unsettledAt(targetOf('held-1'))

/** A tenant whose holdings are all unsettled but those moved; one read takes `capacity` of them, and none that is gone. */
function world(over: Readonly<{ unsettled?: readonly UnsettledSettings[] }> = {}) {
  const w = {
    unsettled: [...(over.unsettled ?? [SHELL])],
    held: undefined as readonly AssetTarget[] | 'unknown' | undefined,
    capacity: Number.POSITIVE_INFINITY,
    broken: new Set<string>(),
    versions: 'of this one' as 'of this one' | 'of others' | 'unreadable',
    next: NOW,
    rebased: undefined as Awaited<ReturnType<ReleaseSettingsMaintenance['rebase']>> | undefined,
    warnings: [] as string[],
    reads: [] as number[],
    moved: [] as SettingsTarget[],
    decided: [] as unknown[],
    versionReads: 0,
    onRead: async (): Promise<unknown> => undefined,
    onRebase: async (): Promise<unknown> => undefined,
  }
  const refs = (targets: readonly SettingsTarget[]) =>
    targets.flatMap(target => (target.kind === 'asset' ? [target.holdingRef] : []))
  const heldNow = () =>
    w.held ?? w.unsettled.flatMap(({ target }) => (target.kind === 'asset' ? [target] : []))
  let running = 0
  let overlapped = false
  const assets = {
    readHolding: async () => ({ kind: 'holding', holding: { assetRef: 'tool/Shell' } }),
    listVersions: async () =>
      w.versions === 'unreadable'
        ? { kind: 'rejected', reason: 'unavailable' }
        : { kind: 'page', versions: ['v1'], next: null },
    async readVersion() {
      w.versionReads += 1
      const definition = w.versions === 'of others' ? definitionOf('0', ['run']) : EARLIER
      return {
        kind: 'version',
        version: {
          declaration: {
            kind: 'declared',
            definitionRef: settingsDefinitionRef(definition),
            definition,
          },
        },
      }
    },
  }
  const settling = settingsSettling({
    tenantRef: 'tenant-a',
    warn: message => w.warnings.push(message),
    held: async () => heldNow(),
    previous: previousDeclarations({
      assets: async () => assets as never,
      targets: { readTarget: async () => ({ kind: 'not_found' }) },
    }),
    releaseSettings: {
      async unsettled(targets) {
        w.reads.push(targets.length)
        running += 1
        overlapped ||= running > 1
        try {
          if ((await w.onRead()) === 'unknown') return 'unknown'
        } finally {
          running -= 1
        }
        const held = heldNow()
        if (held === 'unknown') return 'unfit'
        const asked = targets.length === 0 ? held : targets
        const isAllThere = refs(asked).every(ref => refs(held).includes(ref) && !w.broken.has(ref))
        if (asked.length > w.capacity || !isAllThere) return 'unfit'
        if (targets.length === 0) return [...w.unsettled]
        return w.unsettled.filter(each =>
          refs([each.target]).some(ref => refs(targets).includes(ref)),
        )
      },
      async rebase(target, decide) {
        await w.onRebase()
        if (w.rebased !== undefined) return w.rebased
        const each = w.unsettled.find(found => found.target === target)!
        w.decided.push(decide(each.stored, w.next))
        w.held ??= heldNow()
        w.unsettled.splice(w.unsettled.indexOf(each), 1)
        w.moved.push(target)
        return { kind: 'rebased', revision: 3 }
      },
    },
  })
  return Object.assign(w, { settling, overlapped: () => overlapped })
}
const many = (count: number) =>
  Array.from({ length: count }, (_, at) => unsettledAt(targetOf(`held-${String(at)}`)))

describe('the passes', () => {
  it('changes that come together are one pass, one that comes while it runs is another, and no two run side by side', async () => {
    const w = world({ unsettled: [] })
    w.onRead = async () => Promise.resolve()
    w.settling.changed()
    w.settling.changed()
    await w.settling.pass()
    expect(w.reads).toHaveLength(2)
    const first = w.settling.pass()
    w.settling.changed()
    await first
    await w.settling.pass()
    expect(w.reads).toHaveLength(5)
    expect(w.overlapped()).toBe(false)
  })

  it.each([
    ['answers unknown', async () => 'unknown'],
    ['throws', async () => Promise.reject(new Error('fixture'))],
  ])(
    'one whose read %s is tried again after a pause, and no more once nothing is left',
    async (_case, read) => {
      const w = world()
      w.onRead = read
      expect(await w.settling.pass()).toBe(false)
      expect(w.warnings).toHaveLength(1)
      w.onRead = async () => undefined
      await vi.advanceTimersToNextTimerAsync()
      await w.settling.close()
      expect(w.reads).toHaveLength(2)
      expect(w.moved).toEqual([SHELL.target])
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('closing waits for the move in hand, and begins no other', async () => {
    const w = world({ unsettled: many(2) })
    let release = (): void => undefined
    w.onRead = () => new Promise(resolve => (release = () => resolve(undefined)))
    const running = w.settling.pass()
    await vi.waitFor(() => expect(w.reads).toHaveLength(1))
    let isClosed = false
    const closing = w.settling.close().then(() => (isClosed = true))
    await new Promise(resolve => setImmediate(resolve))
    expect(isClosed).toBe(false)
    release()
    await closing
    expect(await running).toBe(false)
    w.settling.changed()
    await w.settling.pass()
    expect(w.reads).toHaveLength(1)
    expect(w.moved).toEqual([])
  })
})

describe('more than one read holds', () => {
  it('what fits is one read, however much it is', async () => {
    const w = world({ unsettled: many(300) })
    expect(await w.settling.pass()).toBe(true)
    expect(w.reads).toEqual([0])
    expect(w.moved).toHaveLength(300)
  })

  it('what does not is read by batches: every target is moved, and the reads grow with the batches', async () => {
    const readsOf = async (count: number) => {
      const w = world({ unsettled: many(count) })
      w.capacity = 128
      expect(await w.settling.pass()).toBe(true)
      expect(w.moved).toHaveLength(count)
      expect(w.warnings).toEqual([])
      return w.reads
    }
    expect(await readsOf(200)).toEqual([0, 64, 64, 64, 8])
    expect(await readsOf(400)).toHaveLength(8)
  })

  it('a store that cannot be read is not asked for batches', async () => {
    const w = world({ unsettled: many(130) })
    w.onRead = async () => 'unknown'
    expect(await w.settling.pass()).toBe(false)
    expect(w.reads).toEqual([0])
  })

  it('a batch that is still too much is halved until it fits', async () => {
    const w = world({ unsettled: many(130) })
    w.capacity = 20
    expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toHaveLength(130)
  })

  it('one that cannot be read keeps none of the others, and is tried again', async () => {
    const w = world({ unsettled: many(130) })
    w.capacity = 128
    w.broken.add('held-70')
    expect(await w.settling.pass()).toBe(false)
    expect(w.moved).toHaveLength(129)
    expect(w.warnings).toEqual([expect.stringContaining('could not all be read')])
    w.broken.clear()
    await vi.advanceTimersToNextTimerAsync()
    expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toHaveLength(130)
  })

  it('one removed between two batches is not moved, and the next pass is whole without it', async () => {
    const w = world({ unsettled: many(130) })
    w.capacity = 128
    const before = w.unsettled.map(({ target }) => target as AssetTarget)
    w.held = before
    w.onRead = async () => {
      if (w.reads.length !== 2) return
      w.unsettled.splice(100, 1)
      w.held = before.filter(({ holdingRef }) => holdingRef !== 'held-100')
    }
    expect(await w.settling.pass()).toBe(false)
    expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toHaveLength(129)
    expect(w.moved).not.toContainEqual(targetOf('held-100'))
  })

  it('a tenant whose holdings cannot be told is tried again', async () => {
    const w = world()
    w.held = 'unknown'
    expect(await w.settling.pass()).toBe(false)
    expect(w.moved).toEqual([])
  })
})

describe('what a read came upon', () => {
  const seen = ({ target, declared, stored }: UnsettledSettings) => ({
    target,
    declared,
    revision: stored.state.revision,
  })

  it('is moved before the read is answered, by one attempt however many came upon it, and the rest of the tenant is not read for it', async () => {
    const w = world({ unsettled: many(3) })
    const [one, two] = w.unsettled.map(seen)
    const all = [[one!], [one!, two!], [two!], [one!]].map(each => w.settling.settleFor(each))
    expect(await Promise.all(all)).toEqual([true, true, true, true])
    expect(w.moved).toEqual([one!.target, two!.target])
    expect(w.reads).toEqual([1, 1])
    expect(w.overlapped()).toBe(false)
  })

  it('more than one read takes is settled by batches', async () => {
    const w = world({ unsettled: many(130) })
    w.capacity = 100
    expect(await w.settling.settleFor(w.unsettled.map(seen))).toBe(true)
    expect(w.moved).toHaveLength(130)
  })

  it('nothing come upon is nothing read', async () => {
    const w = world()
    expect(await w.settling.settleFor([])).toBe(false)
    expect(w.reads).toEqual([])
  })

  it.each([
    ['no version declares what it was set under', { versions: 'of others' }],
    ['it does not commit', { rebased: { kind: 'unavailable', phase: 'commit' } }],
    ['the store answers nothing', { onRead: async () => 'unknown' }],
    ['the store throws', { onRead: async () => Promise.reject(new Error('fixture')) }],
  ])(
    'one that stays, as %s, is tried by the first read and by none after it, until something of it changes',
    async (_case, state) => {
      const w = Object.assign(world(), state)
      expect(await w.settling.settleFor([seen(SHELL)])).toBe(true)
      const after = [w.reads.length, w.versionReads, w.warnings.length]
      for (let time = 0; time < 3; time += 1)
        expect(await w.settling.settleFor([seen(SHELL)])).toBe(false)
      expect([w.reads.length, w.versionReads, w.warnings.length]).toEqual(after)
      expect(await w.settling.settleFor([{ ...seen(SHELL), revision: 3 }])).toBe(true)
      const declared = settingsDefinitionRef(definitionOf('3', ['run']))
      expect(await w.settling.settleFor([{ ...seen(SHELL), declared }])).toBe(true)
    },
  )

  it('one a pass left is not tried by a read, and a later pass keeps it so', async () => {
    const w = world()
    w.versions = 'of others'
    for (let time = 0; time < 2; time += 1) {
      expect(await w.settling.pass()).toBe(true)
      expect(await w.settling.settleFor([seen(SHELL)])).toBe(false)
    }
    expect(w.reads).toEqual([0, 0])
    expect(w.versionReads).toBe(1)
  })

  it('one that could not be moved is still tried again by the passes', async () => {
    const w = world()
    w.rebased = { kind: 'unavailable', phase: 'commit' }
    await w.settling.pass()
    expect(await w.settling.settleFor([seen(SHELL)])).toBe(false)
    w.rebased = undefined
    await vi.advanceTimersToNextTimerAsync()
    expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toEqual([SHELL.target])
  })

  it('one known to stay is not tried by a read while a pass is busy with another', async () => {
    const w = world({ unsettled: many(2) })
    w.rebased = { kind: 'unavailable', phase: 'commit' }
    await w.settling.pass()
    const [, second] = w.unsettled.map(seen)
    let release = (): void => undefined
    w.onRebase = () => new Promise(resolve => (release = () => resolve(undefined)))
    const running = w.settling.pass()
    await vi.waitFor(() => expect(w.reads).toHaveLength(2))
    await new Promise(resolve => setImmediate(resolve))
    const read = w.settling.settleFor([second!])
    w.onRebase = async () => undefined
    release()
    expect(await read).toBe(false)
    await running
    expect(w.reads).toEqual([0, 0])
  })

  it('a closed one tries nothing', async () => {
    const w = world()
    await w.settling.close()
    expect(await w.settling.settleFor([seen(SHELL)])).toBe(false)
    expect(w.reads).toEqual([])
  })
})

describe('a move', () => {
  it.each([
    [
      'the earlier declarations cannot be read',
      'unreadable',
      undefined,
      'earlier declarations unavailable',
    ],
    [
      'it does not commit',
      'of this one',
      { kind: 'unavailable', phase: 'commit' },
      'rebase commit unavailable',
    ],
  ] as const)('is not over and says so when %s', async (_case, versions, rebased, says) => {
    const w = world()
    Object.assign(w, { versions, rebased })
    expect(await w.settling.pass()).toBe(false)
    expect(w.warnings).toEqual([expect.stringContaining(says)])
  })

  it('is not over when the stored values changed meanwhile', async () => {
    const w = world()
    w.rebased = { kind: 'undecided' }
    expect(await w.settling.pass()).toBe(false)
  })

  it('an independent target is left to who opens it', async () => {
    const target = {
      kind: 'independent',
      providerId: 'p',
      definitionId: 'd',
      scopeRef: 'tenant-a',
    } as const
    const w = world({ unsettled: [unsettledAt(target), SHELL] })
    expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toEqual([SHELL.target])
  })

  it('says which decisions were lost to a change, and nothing of what they were', async () => {
    const w = world()
    w.next = definitionOf('2', ['limit'])
    expect(await w.settling.pass()).toBe(true)
    expect(w.warnings).toEqual([expect.stringMatching(/tool:Shell.*what was set of run:/)])
    expect(w.warnings[0]).not.toContain('deny')
  })

  it('stays quiet when everything was kept', async () => {
    const w = world()
    expect(await w.settling.pass()).toBe(true)
    expect(w.warnings).toEqual([])
  })
})

describe('when no version declares what the values were set under', () => {
  const lost = () => {
    const w = world()
    w.versions = 'of others'
    return w
  }

  it('they are left as stored; the versions are not read again until the asset declares something else', async () => {
    const w = lost()
    for (let time = 0; time < 3; time += 1) expect(await w.settling.pass()).toBe(true)
    expect(w.moved).toEqual([])
    expect(w.versionReads).toBe(1)
    expect(w.warnings).toEqual([expect.stringContaining('a person can clear them')])
    w.unsettled[0] = { ...SHELL, declared: settingsDefinitionRef(definitionOf('3', ['run'])) }
    await w.settling.pass()
    expect(w.versionReads).toBe(2)
  })

  it('what is remembered is of the declaration the values were set under, and not of another', async () => {
    const w = lost()
    await w.settling.pass()
    const definitionRef = settingsDefinitionRef(definitionOf('0', ['limit']))
    w.unsettled[0] = { ...SHELL, stored: { ...SHELL.stored, definitionRef } }
    await w.settling.pass()
    expect(w.versionReads).toBe(2)
  })

  it('what is remembered goes with the holding', async () => {
    const w = lost()
    await w.settling.pass()
    w.unsettled.length = 0
    await w.settling.pass()
    w.unsettled.push(SHELL)
    await w.settling.pass()
    expect(w.versionReads).toBe(2)
  })

  it('a move that is tried again does not look for its earlier declaration again', async () => {
    const w = world()
    w.rebased = { kind: 'unavailable', phase: 'commit' }
    await w.settling.pass()
    await w.settling.pass()
    w.rebased = undefined
    expect(await w.settling.pass()).toBe(true)
    expect(w.versionReads).toBe(1)
  })

  it('a person who asks gets them moved: a gate the declaration takes keeps its decision, the rest goes', async () => {
    const w = lost()
    await w.settling.settle(SHELL.target)
    expect(w.decided).toEqual([
      [
        { sourceId: 'tenant', itemId: 'run', disposition: 'retain' },
        { sourceId: 'tenant', itemId: 'limit', disposition: 'discard' },
      ],
    ])
  })
})
