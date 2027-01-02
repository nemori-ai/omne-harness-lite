import { expect, it } from 'vitest'
import { evaluatePermission } from '@omne-harness/permissions'
import { definition, evaluation, source } from './fixtures.ts'

const VALUES = ['deny', 'ask', 'auto']
const PICKS = [null, ...VALUES]
const SETS = [null, ['deny'], ['deny', 'ask'], ['ask', 'auto'], ['auto']]
const BOUNDS = [VALUES, [], ['deny'], ['ask'], ['deny', 'ask'], ['deny', 'auto']]
const LET = { sourceRef: 'agent/let-through', revision: '1' }
const TARGET = 'git push'

type Case = Readonly<{
  byDefault: string
  organization: string | null
  locked: string[] | null
  tenant: string | null
  onTarget: string | null
  session: string | null
  bound: string[]
}>

function* cases(): Generator<Case> {
  for (const byDefault of VALUES)
    for (const organization of PICKS)
      for (const locked of SETS)
        for (const tenant of PICKS)
          for (const onTarget of PICKS)
            for (const session of PICKS)
              for (const bound of BOUNDS)
                if (organization === null || locked === null || locked.includes(organization))
                  yield { byDefault, organization, locked, tenant, onTarget, session, bound }
}

function resultOf(given: Case, letThrough: boolean) {
  const input = evaluation()
  const held = source(given.tenant)
  input.constraints[0].effect.allowedSet = given.bound
  return evaluatePermission({
    ...input,
    target: TARGET,
    declaration: {
      kind: 'available',
      definition: {
        ...definition(),
        targeted: true,
        defaultRule: { pick: given.byDefault, allowedSet: null },
      },
    },
    sources: {
      organization: source(given.organization, given.locked),
      tenant: {
        ...held,
        rule: {
          ...held.rule,
          ...(given.onTarget === null
            ? {}
            : { targets: [{ target: TARGET, pick: given.onTarget }] }),
        },
      },
      session: source(given.session),
    },
    ...(letThrough ? { letThrough: LET } : {}),
  })
}
const valueOf = (result: ReturnType<typeof evaluatePermission>): string => {
  if (result.kind === 'denied') return 'deny'
  if (result.kind !== 'effective') throw new Error(JSON.stringify(result))
  return result.value
}

it('what is let through only turns a result that permits into the least strict one, and never past a layer, a bound or a prohibition', () => {
  let count = 0
  let changed = 0
  for (const given of cases()) {
    const label = JSON.stringify(given)
    const off = valueOf(resultOf(given, false))
    const on = valueOf(resultOf(given, true))
    count += 1
    if (on !== off) changed += 1
    expect(on === off || (off === 'ask' && on === 'auto'), label).toBe(true)
    const room = VALUES.filter(
      value => given.bound.includes(value) && (given.locked ?? VALUES).includes(value),
    )
    if (on !== 'deny') expect(room, label).toContain(on)
    const said = [given.organization, given.onTarget ?? given.tenant, given.session]
    if (said.includes('deny') || given.session !== null) expect(on, label).toBe(off)
    if (off === 'ask' && given.session === null && room.includes('auto'))
      expect(on, label).toBe('auto')
  }
  expect(count).toBeGreaterThan(10_000)
  expect(changed).toBeGreaterThan(50)
})

it('says that it is what was let through, and where the person said so; a result it did not change is said as before', () => {
  const asked: Case = {
    byDefault: 'ask',
    organization: null,
    locked: null,
    tenant: null,
    onTarget: null,
    session: null,
    bound: VALUES,
  }
  const on = resultOf(asked, true)
  expect(on).toMatchObject({ kind: 'effective', value: 'auto', selection: 'let-through' })
  expect(on.kind === 'effective' && on.revisionVector).toContainEqual({
    axis: 'let-through',
    ...LET,
  })
  const off = resultOf(asked, false)
  expect(off.kind === 'effective' && off.revisionVector.map(({ axis }) => axis)).not.toContain(
    'let-through',
  )
  expect(resultOf({ ...asked, tenant: 'auto' }, true)).toMatchObject({ selection: 'pick' })
})

it('gives nothing where a source cannot be read or no order of the values is declared', () => {
  const input = { ...evaluation(), letThrough: LET }
  input.sources.tenant = source('ask')
  expect(
    evaluatePermission({
      ...input,
      sources: { ...input.sources, session: { kind: 'unavailable', sourceRef: 'session' } },
    }).kind,
  ).toBe('unavailable')
  const unordered = {
    ...input,
    declaration: { kind: 'available', definition: { ...definition(), comparison: null } },
  }
  expect(evaluatePermission(unordered)).toMatchObject({ kind: 'effective', value: 'ask' })
})
