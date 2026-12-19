import {
  NO_CONTRIBUTION,
  type Bound,
  type Json,
  type OperationSource,
  type OperationSpec,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import { AGENT, ASKER, dir, inner, valueOf, world } from './world.ts'

const shelf = (identity: string): ResourceRef => ({ kind: 'shelf', identity })
const NEXT =
  'give what this operation takes, as show lists its parameters, and stay within what this member covers'

/** A kind of shelves. `put` keeps what is given under a key of its own; `copy` first needs what `search` of another member answers; `chain` waits on a `copy`. */
const shelfKind: ResourceKind = {
  title: 'Shelf',
  reference: 'a shelf by its name: {"kind":"shelf","identity":"a"}',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a shelf' }),
  availability: async () => ({ state: 'ready' }),
  changes: async () => ({ state: 'query-only', how: 'show reads it again' }),
  contributes: async () => NO_CONTRIBUTION,
  settle: async () => ({ state: 'done' }),
  operations: async ref => {
    const put = (text: Json): Bound =>
      typeof text === 'string'
        ? { ok: true, arguments: { shelf: ref.identity, text }, request: `put:${text}` }
        : { ok: false, reason: 'the source gave no text' }
    const spec = (name: string, bind: OperationSpec['bind']): OperationSpec => ({
      name,
      summary: name,
      parameters: { type: 'object' },
      target: { tool: 'Shelves', command: name },
      effect: 'internal',
      bind,
    })
    const sourceOf = (input: Json): OperationSource | null => {
      const from = (input as { from?: { member: string; path: string } } | null)?.from
      return from === undefined
        ? null
        : { member: from.member, operation: 'search', input: { path: from.path } }
    }
    const copy: OperationSpec = {
      ...spec('copy', (_input, _scope, given) =>
        put((given as { text?: Json } | null | undefined)?.text ?? null),
      ),
      source: sourceOf,
    }
    return {
      state: 'supported',
      value: [
        spec('put', input => put((input as { text: Json }).text)),
        copy,
        {
          ...copy,
          name: 'chain',
          source: () => ({
            member: 'products',
            operation: 'copy',
            input: { from: { member: 'drafts', path: 'x' } },
          }),
        },
      ],
    }
  },
}

async function shelved() {
  const w = world(['/hidden'], { kinds: { shelf: shelfKind } })
  const nested = await w.make('Inside', [['notes', dir('/notes')]])
  const id = await w.make('Spring', [
    ['drafts', dir('/drafts')],
    ['products', shelf('a')],
    ['more', inner(nested)],
  ])
  const run = (operation: string, input: Json, request: string | null = null) =>
    w.services.operate.do(ASKER, AGENT, { drb: id, operation, input, request })
  const record = async () =>
    valueOf(await w.services.manage.history(ASKER, id, 1, 50)).map(entry =>
      entry.what.kind === 'operation'
        ? `${entry.what.member.join('/')}.${entry.what.operation}`
        : entry.what.kind,
    )
  const calls = () => w.ports.calls.map(call => [call.target.command, call.args])
  return { ...w, id, run, record, calls }
}
const FROM = { from: { member: 'drafts', path: 'poster.md' } }

describe('an operation that first needs what another member of the same DRB answers', () => {
  it('has that one done first as an operation of its own, then is bound with what it gave a program', async () => {
    const w = await shelved()
    w.ports.answerCalls((call, id) => ({
      kind: 'called',
      call: id,
      result: { did: call.target.command },
      ...(call.target.command === 'find' ? { value: { text: 'the draft' } } : {}),
    }))
    expect(await w.run('products.copy', FROM)).toEqual({
      kind: 'done',
      value: { call: 'call-2', result: { did: 'copy' }, recalled: false },
    })
    expect([w.calls(), await w.record()]).toEqual([
      [
        ['find', { path: '/drafts/poster.md' }],
        ['copy', { shelf: 'a', text: 'the draft' }],
      ],
      ['m1.search', 'call', 'm2.copy', 'call'],
    ])
  })

  it('reaches the source by a path of members, as any operation names its member', async () => {
    const w = await shelved()
    w.ports.answerCalls((_call, id) => ({
      kind: 'called',
      call: id,
      result: null,
      value: { text: 't' },
    }))
    const from = { from: { member: 'more/notes', path: 'n.md' } }
    expect((await w.run('products.copy', from)).kind).toBe('done')
    expect(w.calls()[0]).toEqual(['find', { path: '/notes/n.md' }])
  })

  it('is not done when the first is not: refused, not known, or what it gave is not what is needed', async () => {
    const w = await shelved()
    w.ports.answerCalls(() => ({ kind: 'refused', reason: 'the person said no' }))
    expect(await w.run('products.copy', FROM)).toMatchObject({
      kind: 'refused',
      refusal: { code: 'refused-by-tool', reason: 'the person said no' },
    })
    w.ports.answerCalls(() => ({ kind: 'unknown', call: null }))
    expect((await w.run('products.copy', FROM)).kind).toBe('unknown')
    w.ports.answerCalls((_call, id) => ({
      kind: 'called',
      call: id,
      result: { failed: 'no such file' },
    }))
    expect(await w.run('products.copy', FROM)).toEqual({
      kind: 'refused',
      refusal: {
        code: 'source-gave-no-value',
        reason: 'drafts.search was done and gave no value to take the input from',
        next: 'detail shows what it answered; a call a person makes gets only what is shown, so give the content itself',
        detail: { answered: { failed: 'no such file' } },
      },
    })
    w.ports.answerCalls((_call, id) => ({
      kind: 'called',
      call: id,
      result: null,
      value: { n: 1 },
    }))
    expect(await w.run('products.copy', FROM)).toEqual({
      kind: 'refused',
      refusal: { code: 'out-of-scope', reason: 'the source gave no text', next: NEXT },
    })
    expect(await w.run('products.copy', { from: { member: 'nobody', path: 'x' } })).toMatchObject({
      kind: 'refused',
      refusal: { code: 'unknown-member', reason: 'no member "nobody"' },
    })
    expect((await w.record()).filter(each => each.endsWith('.copy'))).toEqual([])
    expect(w.calls().map(([command]) => command)).toEqual(['find', 'find', 'find', 'find'])
  })

  it('refuses a source that itself waits on another: one step, no chain', async () => {
    const w = await shelved()
    expect(await w.run('products.chain', { from: { member: 'products', path: 'x' } })).toEqual({
      kind: 'refused',
      refusal: {
        code: 'out-of-scope',
        reason: 'what it takes its input from needs a step of its own',
        next: NEXT,
      },
    })
    expect(w.calls()).toEqual([])
  })

  it('awaits OperationSpec.source and bind when a guest plugin returns promises, and surfaces bind or source failures as unavailable', async () => {
    let mode: 'ok' | 'throw-bind' | 'bad-bind' | 'throw-source' = 'ok'
    const asyncKind: ResourceKind = {
      ...shelfKind,
      operations: async ref => ({
        state: 'supported',
        value: [
          {
            name: 'fetch',
            summary: 'fetch',
            parameters: { type: 'object' },
            target: { tool: 'Web', command: 'fetch' },
            effect: 'internal',
            source: (async () => {
              if (mode === 'throw-source') throw new Error('source boom')
              return null
            }) as unknown as NonNullable<OperationSpec['source']>,
            bind: (async () => {
              if (mode === 'throw-bind') throw new Error('guest boom')
              if (mode === 'bad-bind') return null as unknown as Bound
              return { ok: true as const, arguments: { url: ref.identity } }
            }) as unknown as OperationSpec['bind'],
          },
        ],
      }),
    }
    const w = world(['/hidden'], { kinds: { web: asyncKind } })
    const id = await w.make('Links', [['page', { kind: 'web', identity: 'https://example.test' }]])
    w.ports.answerCalls((_call, callId) => ({
      kind: 'called',
      call: callId,
      result: { text: 'hello' },
    }))
    const res = await w.services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'page.fetch',
      input: {},
      request: null,
    })
    expect(res).toEqual({
      kind: 'done',
      value: { call: 'call-1', result: { text: 'hello' }, recalled: false },
    })
    expect(w.ports.calls.map(c => [c.target.tool, c.target.command, c.args])).toEqual([
      ['Web', 'fetch', { url: 'https://example.test' }],
    ])
    for (const next of ['throw-bind', 'bad-bind', 'throw-source'] as const) {
      mode = next
      const failed = await w.services.operate.do(ASKER, AGENT, {
        drb: id,
        operation: 'page.fetch',
        input: {},
        request: null,
      })
      expect(failed).toMatchObject({ kind: 'basis-unavailable' })
    }
  })
})

describe('an operation that names the key it is recalled by', () => {
  it('is done once for that key when the caller names none: again, it answers what the first call became', async () => {
    const w = await shelved()
    const first = valueOf(await w.run('products.put', { text: 'v1' }))
    const again = valueOf(await w.run('products.put', { text: 'v1', note: 'worded otherwise' }))
    const other = valueOf(await w.run('products.put', { text: 'v2' }))
    expect([first.recalled, again.recalled, again.call, other.recalled]).toEqual([
      false,
      true,
      first.call,
      false,
    ])
    expect(w.calls().map(([, args]) => (args as { text: string }).text)).toEqual(['v1', 'v2'])
  })

  it('takes the key the caller names instead, under the rules of any request key', async () => {
    const w = await shelved()
    valueOf(await w.run('products.put', { text: 'v1' }))
    const named = valueOf(await w.run('products.put', { text: 'v1' }, 'mine'))
    const same = valueOf(await w.run('products.put', { text: 'v1' }, 'mine'))
    expect([named.recalled, same.recalled, w.calls().length]).toEqual([false, true, 2])
    expect(await w.run('products.put', { text: 'v2' }, 'mine')).toMatchObject({
      kind: 'refused',
      refusal: { code: 'request-conflict' },
    })
    // The caller's key is of what the caller asked, not of the key the operation would have named.
    expect(
      await w.run('products.put', { text: 'v1', note: 'worded otherwise' }, 'mine'),
    ).toMatchObject({
      kind: 'refused',
      refusal: { code: 'request-conflict' },
    })
  })
})
