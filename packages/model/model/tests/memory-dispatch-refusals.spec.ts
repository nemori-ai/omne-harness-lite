import { describe, expect, it } from 'vitest'
import {
  decodeDispatchId,
  type LlmModelRequest,
  type MaterializationReceipt,
} from '@omne-harness/model-contract'
import { type TransportFact } from '@omne-harness/model-contract/provider'
import { judgeContentBlock } from '@omne-harness/content-block'
import { judgePart } from '@omne-harness/message'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import {
  adoption,
  fixture,
  instance,
  op,
  proof,
  providerName,
  request,
  unbox,
} from './memory-fixture.ts'

const second = {
  adoption: { ...adoption, name: 'second' },
  provider: providerName('test.invalid'),
  model: 'second',
  credential: { layer: 'official' },
} as const

const twoSuppliers: LlmModelRequest = {
  ...request,
  suppliers: [request.suppliers[0], second],
  fallback: true,
  declarations: [request.declarations[0], request.declarations[0]],
}

async function claimed(fixed: LlmModelRequest = request) {
  const f = fixture()
  const admit = { ...f.admit, request: fixed }
  const { commands } = createMemoryModelCommands(f.options)
  unbox(await commands.admit(admit))
  const execution = unbox(
    await commands.claim({
      ...admit,
      operation: op('claim'),
      instance: instance(),
      continuity: proof(admit.call),
    }),
  )
  let serial = 0
  async function write() {
    return {
      ...execution,
      operation: op(`write-${++serial}`),
      expected: unbox(await commands.loadRecovery(admit)).state.revision,
    }
  }
  return { ...f, admit, commands, write }
}

const dispatch = unbox(decodeDispatchId('mdisp_one'))

function textBlock() {
  const judged = judgeContentBlock({
    kind: 'text',
    id: 'text-one',
    visibility: { toHuman: true, toModel: true },
    text: 'hello',
  })
  if ('rejected' in judged || judged.ok.kind !== 'text') throw new Error('fixture block')
  return judged.ok
}

describe('the first dispatch of a call', () => {
  it('prepares for the first supplier of the request without a policy decision', async () => {
    const f = await claimed(twoSuppliers)
    unbox(
      await f.commands.prepareDispatch({
        ...(await f.write()),
        dispatch,
        supplier: twoSuppliers.suppliers[0],
        policyDecision: null,
      }),
    )
    expect(unbox(await f.commands.dispatches(f.admit)).map(record => record.supplier)).toEqual([
      twoSuppliers.suppliers[0],
    ])
  })

  it.each([
    ['a supplier that the request does not name', request, second, null, 'outside-request'],
    ['the second supplier of the request', twoSuppliers, second, null, 'first-supplier'],
    [
      'the first supplier with a policy decision',
      twoSuppliers,
      request.suppliers[0],
      proof('policy', 'retry'),
      'first-supplier',
    ],
  ] as const)(
    'refuses %s and records no dispatch',
    async (_name, fixed, supplier, policyDecision, reason) => {
      const f = await claimed(fixed)
      expect(
        await f.commands.prepareDispatch({
          ...(await f.write()),
          dispatch,
          supplier,
          policyDecision,
        }),
      ).toEqual({ failure: { kind: 'invalid', field: 'supplier', reason } })
      expect(unbox(await f.commands.dispatches(f.admit))).toEqual([])
    },
  )
})

describe('the dispatches of a call that goes through the batch interface first', () => {
  const batched: LlmModelRequest = { ...request, batchFirst: { waitMs: '5000' } }
  const normal = unbox(decodeDispatchId('mdisp_two'))
  const plan = { supplier: request.suppliers[0], policyDecision: null } as const
  const refusal = (field: string, reason: string) => ({
    failure: { kind: 'invalid', field, reason },
  })

  it('takes the batch only as the first dispatch, and only when the request asks for it', async () => {
    const plain = await claimed()
    expect(
      await plain.commands.prepareDispatch({
        ...(await plain.write()),
        ...plan,
        dispatch,
        batch: true,
      }),
    ).toEqual(refusal('batch', 'first-dispatch-only'))
    const f = await claimed(batched)
    expect(await f.commands.prepareDispatch({ ...(await f.write()), ...plan, dispatch })).toEqual(
      refusal('batch', 'first-dispatch-only'),
    )
    unbox(
      await f.commands.prepareDispatch({ ...(await f.write()), ...plan, dispatch, batch: true }),
    )
    expect(
      await f.commands.prepareDispatch({
        ...(await f.write()),
        ...plan,
        dispatch: normal,
        batch: true,
      }),
    ).toEqual(refusal('batch', 'first-dispatch-only'))
  })

  it('ends the batch lost as it prepares the normal dispatch of a batch nobody can say arrived', async () => {
    const f = await claimed(batched)
    unbox(
      await f.commands.prepareDispatch({ ...(await f.write()), ...plan, dispatch, batch: true }),
    )
    unbox(await f.commands.prepareDispatch({ ...(await f.write()), ...plan, dispatch: normal }))
    expect(unbox(await f.commands.dispatches(f.admit))).toMatchObject([
      { batch: true, account: null, terminal: { fault: { cause: 'runtime-lost' } } },
      { terminal: null },
    ])
  })
})

describe('the receipt of a dispatch', () => {
  async function prepared() {
    const f = await claimed()
    unbox(
      await f.commands.prepareDispatch({
        ...(await f.write()),
        dispatch,
        supplier: request.suppliers[0],
        policyDecision: null,
      }),
    )
    return f
  }
  const bound: MaterializationReceipt = {
    supplier: request.suppliers[0].adoption,
    representation: request.representation,
    payloadDigest: 'a'.repeat(64),
  }
  const reference = { storage: 's', key: 'k', mediaType: 'image/png', bytes: '9', digest: 'd' }
  const medium = { reference, mediaType: 'image/webp', bytes: '4' }

  it.each([
    ['names another supplier adoption', { ...bound, supplier: second.adoption }],
    ['names an empty list of encoded media', { ...bound, media: [] }],
    [
      'names an encoded medium whose byte count is not decimal',
      { ...bound, media: [{ ...medium, bytes: '04' }] },
    ],
    ['names an encoded medium without a type', { ...bound, media: [{ ...medium, mediaType: '' }] }],
    [
      'names a good encoded medium and then a bad one',
      { ...bound, media: [medium, { ...medium, bytes: '04' }] },
    ],
    ['names another representation', { ...bound, representation: second.adoption }],
    [
      'has a payload digest with a leading character too many',
      { ...bound, payloadDigest: `x${'a'.repeat(64)}` },
    ],
    [
      'has a payload digest with a trailing character too many',
      { ...bound, payloadDigest: `${'a'.repeat(64)}x` },
    ],
  ] as const)(
    'is refused when it %s, and the dispatch keeps no receipt',
    async (_name, receipt) => {
      const f = await prepared()
      expect(
        await f.commands.recordMaterialization({
          ...(await f.write()),
          dispatch,
          receipt,
          window: 'w',
        }),
      ).toEqual({ failure: { kind: 'invalid', field: 'receipt', reason: 'binding' } })
      const [record] = unbox(await f.commands.dispatches(f.admit))
      expect(record?.materialization).toBeNull()
      unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'w' }))
    },
  )

  it('keeps the encoded media the receipt names on the dispatch record', async () => {
    const f = await prepared()
    const receipt = {
      ...bound,
      media: [medium, { ...medium, reference: { ...reference, key: 'v' } }],
    }
    unbox(
      await f.commands.recordMaterialization({
        ...(await f.write()),
        dispatch,
        receipt,
        window: 'w',
      }),
    )
    const [record] = unbox(await f.commands.dispatches(f.admit))
    expect(record?.materialization?.receipt).toEqual(receipt)
  })

  it('is recorded when it names the dispatch supplier, the request representation and a digest', async () => {
    const f = await prepared()
    unbox(
      await f.commands.recordMaterialization({
        ...(await f.write()),
        dispatch,
        receipt: bound,
        window: 'w',
      }),
    )
    const [record] = unbox(await f.commands.dispatches(f.admit))
    expect(record?.materialization?.receipt).toEqual(bound)
    expect(
      await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'w' }),
    ).toEqual({ failure: { kind: 'invalid', field: 'window', reason: 'duplicate-or-terminal' } })
  })

  it.each([
    ['is already open', 'taken'],
    ['is empty', ''],
    ['is one byte over 256 bytes encoded', 'x'.repeat(255)],
  ])(
    'records nothing when the window %s: the receipt does not stand alone',
    async (_name, window) => {
      const f = await prepared()
      unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'taken' }))
      expect(
        await f.commands.recordMaterialization({
          ...(await f.write()),
          dispatch,
          receipt: bound,
          window,
        }),
      ).toEqual({ failure: { kind: 'invalid', field: 'window', reason: 'duplicate-or-terminal' } })
      const [record] = unbox(await f.commands.dispatches(f.admit))
      expect(record?.materialization).toBeNull()
    },
  )

  it('is recorded with a window of exactly 256 bytes encoded', async () => {
    const f = await prepared()
    unbox(
      await f.commands.recordMaterialization({
        ...(await f.write()),
        dispatch,
        receipt: bound,
        window: 'x'.repeat(254),
      }),
    )
    const [record] = unbox(await f.commands.dispatches(f.admit))
    expect(record?.materialization?.receipt).toEqual(bound)
  })
})

describe('a completed terminal that forms no message', () => {
  async function receiving() {
    const f = await claimed()
    unbox(
      await f.commands.prepareDispatch({
        ...(await f.write()),
        dispatch,
        supplier: request.suppliers[0],
        policyDecision: null,
      }),
    )
    unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'w' }))
    async function preserve(facts: readonly TransportFact[]) {
      return f.commands.preserve({ ...(await f.write()), dispatch, window: 'w', facts })
    }
    return { ...f, preserve }
  }
  const stop: TransportFact = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }
  const block = textBlock()

  it.each([
    ['holds no block', [stop]],
    [
      'holds a block that was opened and never sealed',
      [
        { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
        { kind: 'block-delta', index: '0', delta: 'hello' },
        stop,
      ],
    ],
    [
      'holds a sealed block and then a block that was opened and never sealed',
      [
        { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
        { kind: 'block-delta', index: '0', delta: 'hello' },
        { kind: 'block-seal', index: '0', block: textBlock() },
        { kind: 'block-open', index: '1', mode: 'append', content: 'text' },
        { kind: 'block-delta', index: '1', delta: 'more' },
        stop,
      ],
    ],
  ] as const)('is refused when the reply %s, and the batch is not kept', async (_name, facts) => {
    const f = await receiving()
    const before = unbox(await f.commands.loadRecovery(f.admit))
    expect(await f.preserve(facts)).toEqual({
      failure: { kind: 'invalid', field: 'termination', reason: 'unsealed-or-empty' },
    })
    expect(unbox(await f.commands.loadRecovery(f.admit))).toEqual(before)
  })

  it('is refused when the sealed blocks do not form one message: two blocks share an identity', async () => {
    const f = await receiving()
    const before = unbox(await f.commands.loadRecovery(f.admit))
    const twice: TransportFact[] = ['0', '1'].flatMap(index => [
      { kind: 'block-open', index, mode: 'append', content: 'text' } as const,
      { kind: 'block-delta', index, delta: block.text } as const,
      { kind: 'block-seal', index, block } as const,
    ])
    expect(await f.preserve([...twice, stop])).toEqual({
      failure: { kind: 'invalid', field: 'termination', reason: 'invalid-completion' },
    })
    expect(unbox(await f.commands.loadRecovery(f.admit))).toEqual(before)
  })

  it('is kept when every block of the reply is sealed', async () => {
    const f = await receiving()
    const snapshot = unbox(
      await f.preserve([
        { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
        { kind: 'block-delta', index: '0', delta: block.text },
        { kind: 'block-seal', index: '0', block },
        stop,
      ]),
    )
    expect(snapshot.blocks).toEqual([{ kind: 'sealed', index: '0', block }])
    expect(
      await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'w2' }),
    ).toEqual({ failure: { kind: 'invalid', field: 'window', reason: 'duplicate-or-terminal' } })
  })

  it('a reply cut at the output limit ends without forming a message, even when it holds no block', async () => {
    const f = await receiving()
    unbox(
      await f.preserve([
        {
          kind: 'ended',
          termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
        },
      ]),
    )
    const [record] = unbox(await f.commands.dispatches(f.admit))
    expect(record?.terminal).toEqual({
      kind: 'completed',
      reason: 'limit',
      truncation: 'output-budget',
    })
  })
})

describe('the replay of a finish on a dispatch without a receipt', () => {
  async function unreceipted() {
    const f = await claimed()
    unbox(
      await f.commands.prepareDispatch({
        ...(await f.write()),
        dispatch,
        supplier: request.suppliers[0],
        policyDecision: null,
      }),
    )
    unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch, window: 'w' }))
    return f
  }
  const visibility = { toHuman: true, toModel: true }
  const stop: TransportFact = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }

  it('keeps a reply of thinking alone, as reasoning of unknown origin', async () => {
    const f = await unreceipted()
    const judged = judgePart({ kind: 'thinking', id: 'th', visibility, text: 'pondering' })
    if (!('ok' in judged) || judged.ok.kind !== 'thinking') throw new Error('fixture part')
    const thinking = judged.ok
    const snapshot = unbox(
      await f.commands.preserve({
        ...(await f.write()),
        dispatch,
        window: 'w',
        facts: [
          { kind: 'block-open', index: '0', mode: 'append', content: 'thinking' },
          { kind: 'block-delta', index: '0', delta: 'pondering' },
          { kind: 'block-seal', index: '0', block: thinking },
          stop,
        ],
      }),
    )
    expect(snapshot.blocks).toEqual([{ kind: 'sealed', index: '0', block: thinking }])
  })

  it('refuses a reply with reasoning state by name: the replay format is unknown', async () => {
    const f = await unreceipted()
    const judged = judgePart({
      kind: 'reasoning_state',
      id: 'rs',
      visibility: { toHuman: false, toModel: true },
      payload: { kind: 'string', value: 'opaque' },
      pairs: [],
    })
    if (!('ok' in judged) || judged.ok.kind !== 'reasoning_state') throw new Error('fixture part')
    expect(
      await f.commands.preserve({
        ...(await f.write()),
        dispatch,
        window: 'w',
        facts: [{ kind: 'block-seal', index: '0', block: judged.ok }, stop],
      }),
    ).toEqual({
      failure: { kind: 'invalid', field: 'termination', reason: 'replay-format-unknown' },
    })
  })
})
