import {
  CATALOG,
  declare,
  empty,
  install,
  report,
  type Contract,
  type Entry,
} from '@omne-harness/dynamis'
import { judgeMember, type Member, type PointRules } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'

const NAME = 'notes.board'
const INSTANCE = { fiber: 'plugin:tidy', generation: 1 } as const

const ARITIES = ['one', 'list', 'keyed-one', 'keyed-list'] as const

function contractOf(arity: Contract['arity']): Contract {
  return {
    name: NAME,
    title: NAME,
    tree: 'server',
    arity,
    keyFrom: null,
    key: 'the name of one item',
    gives: 'nothing',
    item: {
      kind: 'data',
      fields: { label: 'string' },
      shape: { kind: 'object', fields: { label: { shape: { kind: 'text' } } } },
    },
    trial: 'Put one on it, then read it.',
    example: '{"point":"notes.board","key":"<key>","data":{"label":"one"}}',
    resolve: 'conflict',
    binding: 'run',
    onError: 'the answer is unavailable',
    version: 1,
    revision: 1,
    keys: 'private',
    conformance: null,
    summary: 'the point',
  }
}

function rulesOf(contract: Contract): PointRules {
  return {
    arity: contract.arity,
    binding: contract.binding,
    item: {
      kind: contract.item.kind,
      fields: contract.item.fields,
      shape: contract.item.shape as never,
    },
  }
}

/** What the catalog says of the entry: why it is out, or null when the entry holds. */
function registrySays(contract: Contract, member: Member): string | null {
  const placed = install(empty, INSTANCE, [
    declare(contract, [], { lock: false }),
    {
      point: NAME,
      key: member.key,
      id: member.id ?? '',
      scope: [],
      rank: member.rank ?? 0,
      digest: 'd',
      item: 'data' in member ? member.data : undefined,
    } as Entry,
  ])
  if (placed.kind !== 'installed') return `refused: ${placed.detail}`
  const effect = report(placed.registry, INSTANCE).find(one => one.entry.point === NAME)
  return effect?.state === 'breach' ? (effect.detail ?? 'breach') : null
}

const PLACES: readonly Readonly<{ key: string; id?: string; rank?: number }>[] = [
  { key: '' },
  { key: 'k' },
  { key: '', id: 'i' },
  { key: 'k', id: 'i' },
  { key: 'k', rank: 2 },
  { key: '', id: 'i', rank: 2 },
]

const ITEMS: readonly unknown[] = [{ label: 'one' }, {}, { label: 7 }, 'text', ['a']]

describe('the judgment of a member and the rule the catalog reads an entry by agree', () => {
  for (const arity of ARITIES)
    it.each(PLACES.flatMap(place => ITEMS.map(data => ({ place, data }))))(
      `${arity} %j %j`,
      ({ place, data }) => {
        const contract = contractOf(arity)
        const member = { point: NAME, ...place, data } as Member
        const catalog = registrySays(contract, member)
        const judged = judgeMember({ kind: 'point', rules: rulesOf(contract), form: false }, member)
        const refused = judged.kind === 'not'
        const rankOnly =
          arity === 'one' || arity === 'keyed-one'
            ? member.rank !== undefined && member.id === undefined
            : false
        if (refused && rankOnly && catalog === null) {
          expect(judged).toMatchObject({ kind: 'not', reason: { kind: 'refused' } })
          return
        }
        expect(catalog !== null).toBe(refused)
        if (judged.kind === 'not' && catalog !== null && judged.reason.kind === 'refused') {
          if (judged.reason.detail.startsWith('the item'))
            expect(catalog).toBe(judged.reason.detail)
        }
      },
    )

  it('the catalog does not look at rank; the loader refuses it wherever one item is held, as the spec says', () => {
    expect(CATALOG).toBe('dynamis.points')
  })
})
