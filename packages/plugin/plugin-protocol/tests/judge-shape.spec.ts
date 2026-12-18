import {
  judgeMember,
  type Member,
  type PointRules,
  type Target,
} from '@omne-harness/plugin-protocol'
import { expect, it } from 'vitest'

const shape = {
  kind: 'object',
  fields: {
    label: { shape: { kind: 'text' } },
    order: { shape: { kind: 'integer' }, optional: true },
    look: { shape: { kind: 'literal', values: ['plain', 'bold'] } },
  },
} as const

const rules = (over: Partial<PointRules> = {}): PointRules => ({
  arity: 'keyed-one',
  binding: 'run',
  item: { kind: 'data', fields: { label: 'string', look: 'string' }, shape },
  ...over,
})

const at = (): Target => ({ kind: 'point', rules: rules(), form: false })
const member = (data: unknown): Member => ({ point: 'notes.board', key: 'pins', data }) as Member

it('a data member that fits the shape of its point is held', () => {
  expect(judgeMember(at(), member({ label: 'Pins', look: 'bold' }))).toEqual({ kind: 'data' })
  expect(judgeMember(at(), member({ label: 'Pins', look: 'plain', order: 2 }))).toEqual({
    kind: 'data',
  })
})

it('a data member that does not fit is refused, saying the field, what was given and what it takes', () => {
  expect(judgeMember(at(), member({ look: 'bold' }))).toEqual({
    kind: 'not',
    reason: {
      kind: 'misfit',
      misfit: { at: ['label'], given: 'nothing', allows: 'text' },
    },
  })
  expect(judgeMember(at(), member({ label: 7, look: 'bold' }))).toEqual({
    kind: 'not',
    reason: {
      kind: 'misfit',
      misfit: { at: ['label'], given: 'the number 7', allows: 'text' },
    },
  })
  expect(judgeMember(at(), member({ label: 'Pins', look: 'loud' }))).toEqual({
    kind: 'not',
    reason: {
      kind: 'misfit',
      misfit: { at: ['look'], given: 'the text "loud"', allows: 'one of "plain", "bold"' },
    },
  })
  expect(judgeMember(at(), member({ label: 'Pins', look: 'bold', extra: 1 }))).toEqual({
    kind: 'not',
    reason: {
      kind: 'misfit',
      misfit: { at: ['extra'], given: 'the number 1', allows: 'no field of this name' },
    },
  })
})

it('on a point with a form the data is still held to the shape; the fields are checked on what the form makes', () => {
  const formed: Target = { kind: 'point', rules: rules(), form: true }
  expect(judgeMember(formed, member({ label: 'Pins', look: 'bold' }))).toEqual({ kind: 'data' })
  expect(judgeMember(formed, member({ look: 'bold' }))).toEqual({
    kind: 'not',
    reason: { kind: 'misfit', misfit: { at: ['label'], given: 'nothing', allows: 'text' } },
  })
  const plain: Target = {
    kind: 'point',
    rules: rules({ item: { kind: 'data', fields: { label: 'string' } } }),
    form: true,
  }
  expect(judgeMember(plain, member({ made: 'by the form' }))).toEqual({ kind: 'data' })
})

it('a point that declares no shape still checks the fields it declares, as the catalog does', () => {
  const plain: Target = {
    kind: 'point',
    rules: {
      arity: 'keyed-one',
      binding: 'run',
      item: { kind: 'data', fields: { label: 'string' } },
    },
    form: false,
  }
  expect(judgeMember(plain, member({ label: 'Pins' }))).toEqual({ kind: 'data' })
  expect(judgeMember(plain, member({ label: 7 }))).toEqual({
    kind: 'not',
    reason: { kind: 'refused', detail: 'the item lacks label (string)' },
  })
  expect(judgeMember(plain, member('text'))).toEqual({
    kind: 'not',
    reason: { kind: 'refused', detail: 'the item is not an object' },
  })
})

it('what a code member gives is not judged before it is loaded', () => {
  const code: Member = {
    point: 'notes.board',
    key: 'pins',
    module: 'pins.js',
    export: 'pins',
  } as Member
  const pure: Target = {
    kind: 'point',
    rules: {
      arity: 'keyed-one',
      binding: 'run',
      item: { kind: 'pure', fields: { render: 'function' }, shape },
    },
    form: false,
  }
  expect(judgeMember(pure, code)).toEqual({ kind: 'code', form: 'generic' })
})

it('whether a point is open is a question about the way, not about one item', () => {
  // The tool that previews the points probes with a stand-in item. The probe asks "does this point take data at
  // all", so it is judged by rules without the shape; were the shape passed, every shaped point would read closed.
  const probe = member({ label: 'Pins' })
  const withoutShape: Target = {
    kind: 'point',
    rules: {
      arity: 'keyed-one',
      binding: 'run',
      item: { kind: 'data', fields: { label: 'string' } },
    },
    form: false,
  }
  expect(judgeMember(withoutShape, probe)).toEqual({ kind: 'data' })
  expect(judgeMember(at(), probe)).toMatchObject({ kind: 'not', reason: { kind: 'misfit' } })
})

it('a key that does not fit what the point says a key looks like is refused', () => {
  const keyed: Target = {
    kind: 'point',
    rules: {
      arity: 'keyed-one',
      binding: 'run',
      item: { kind: 'data', fields: { label: 'string' }, shape },
      keyShape: { kind: 'pattern', pattern: '^[a-z.]+$', says: 'lower case letters and dots' },
    },
    form: false,
  }
  const good = { point: 'notes.board', key: 'shell.app', data: { label: 'a', look: 'bold' } }
  expect(judgeMember(keyed, good as Member)).toEqual({ kind: 'data' })
  const bad = { point: 'notes.board', key: 'Shell App', data: { label: 'a', look: 'bold' } }
  expect(judgeMember(keyed, bad as Member)).toEqual({
    kind: 'not',
    reason: {
      kind: 'misfit',
      misfit: {
        at: ['key'],
        given: 'the text "Shell App"',
        allows: 'text matching ^[a-z.]+$',
      },
    },
  })
})
