import { describe, expect, it, vi } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import { adoptedContent } from '../src/engine/adopted-content.ts'
import { mainAsking } from '../src/engine/main-selection.ts'
import type { LoopDrive } from '../src/engine/drive.ts'
import { modelPosition } from '../src/engine/model-call.ts'

const seen = { toHuman: true, toModel: true }
const REF = {
  storage: 'media',
  key: 'k-1',
  mediaType: 'audio/wav',
  bytes: '64',
  digest: `sha256:${'a'.repeat(64)}`,
}
const words = { kind: 'text', id: 't', visibility: seen, text: 'here' } as ContentBlock
const recording = (more: object = {}) =>
  ({
    kind: 'voice',
    id: 'v',
    visibility: seen,
    ref: REF,
    transcript: null,
    ...more,
  }) as ContentBlock
const SNAPSHOT = {
  outcome: 'converted',
  definition: { name: 'voice', revision: '1' },
  engine: { name: 'voice.fixture', revision: '1' },
  text: null,
  others: [],
}
const ACCESS = { principal: 'p', tenant: 't' }
const CONDITIONS = { source: 'conditions' }
const EXECUTION = 'aexec_0123456789abcdefghjkmnpq'
const HISTORY = { owner: 'history' }
const signal = new AbortController().signal

function hostWith(
  options: {
    port?: boolean
    definition?: object
    conditions?: unknown
    selected?: unknown
    prepared?: unknown
  } = {},
) {
  const definition = options.definition ?? { input: ['text'] }
  const read = vi.fn(async () => options.conditions ?? { ok: CONDITIONS })
  const select = vi.fn(
    async () => options.selected ?? { ok: { resolution: { profile: { definition } } } },
  )
  const prepare = vi.fn(
    async (input: { blocks: readonly ContentBlock[] }) =>
      options.prepared ?? { ok: input.blocks.map(block => ({ ...block, snapshot: SNAPSHOT })) },
  )
  const host = {
    deps: {
      conditions: { read },
      selection: { select },
      ...(options.port === false ? {} : { representations: { prepare } }),
    },
    access: ACCESS,
    authority: { owner: 'advance' },
    scope: { owner: 'scope' },
    execution: EXECUTION,
    signal,
  } as unknown as LoopDrive<unknown, ContentBlock>
  return { host, read, select, prepare }
}
const adopt = (host: LoopDrive<unknown, ContentBlock>, content: readonly ContentBlock[]) =>
  adoptedContent(host, { history: HISTORY } as never, 7, content)

describe('the content of a tool result as Agent adopts it (formal.md T2, C7)', () => {
  it('is the content as it came, choosing no model, without the adoption port', async () => {
    const { host, select } = hostWith({ port: false })
    expect(await adopt(host, [recording()])).toEqual({ ok: [recording()] })
    expect(select).not.toHaveBeenCalled()
  })

  it.each([
    ['words alone', [words]],
    ['a medium with its snapshot', [recording({ snapshot: SNAPSHOT })]],
    [
      'a medium the model does not see',
      [recording({ visibility: { toHuman: true, toModel: false } })],
    ],
  ])('is the content as it came, choosing no model, for %s', async (_, content) => {
    const { host, read, select, prepare } = hostWith()
    expect(await adopt(host, content as ContentBlock[])).toEqual({ ok: content })
    expect([read, select, prepare].map(port => port.mock.calls.length)).toEqual([0, 0, 0])
  })

  it('asks for the main model as a model step does, and hands its capability and the signal to the port', async () => {
    const { host, read, select, prepare } = hostWith({
      definition: { input: ['text', 'voice'], fileTypes: ['application/pdf'] },
    })
    const answer = await adopt(host, [words, recording()])
    expect(answer).toEqual({
      ok: [
        { ...words, snapshot: SNAPSHOT },
        { ...recording(), snapshot: SNAPSHOT },
      ],
    })
    expect(read).toHaveBeenCalledWith({ ...ACCESS, advance: { owner: 'advance' }, previous: null })
    expect(select).toHaveBeenCalledWith({
      ...ACCESS,
      advance: { owner: 'advance' },
      purpose: 'main',
      position: modelPosition(EXECUTION as never, 7),
      history: HISTORY,
      conditions: CONDITIONS,
      alterations: [],
      scope: { owner: 'scope' },
    })
    expect(prepare).toHaveBeenCalledWith({
      ...ACCESS,
      blocks: [words, recording()],
      capability: { input: ['text', 'voice'], fileTypes: ['application/pdf'] },
      signal,
    })
  })

  it('gives the port no file types when the model lists none', async () => {
    const { host, prepare } = hostWith()
    await adopt(host, [recording()])
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ capability: { input: ['text'], fileTypes: [] } }),
    )
  })

  it('answers the failure of the conditions, of the choice or of the port, asking nothing after it', async () => {
    const down = { failure: { kind: 'unavailable', owner: 'x', diagnostic: 'down' } }
    const failing = hostWith({ conditions: down })
    expect(await adopt(failing.host, [recording()])).toEqual(down)
    expect(failing.select).not.toHaveBeenCalled()
    const unchosen = hostWith({ selected: down })
    expect(await adopt(unchosen.host, [recording()])).toEqual(down)
    expect(unchosen.prepare).not.toHaveBeenCalled()
    expect(await adopt(hostWith({ prepared: down }).host, [recording()])).toEqual(down)
  })
})

describe('what a step asks the selection port for the model of the main purpose', () => {
  it('carries what a node set, and nothing when it set nothing', async () => {
    const { host } = hostWith()
    const read = { history: HISTORY } as never
    const set = { model: 'openai/gpt-6.3-astra', reasoningEffort: 'low' } as const
    const named = await mainAsking(host, read, 7, set)
    expect(named).toMatchObject({ ok: { asked: set, purpose: 'main' } })
    const unnamed = await mainAsking(host, read, 7)
    expect(unnamed).toHaveProperty('ok')
    expect('ok' in unnamed && Object.hasOwn(unnamed.ok, 'asked')).toBe(false)
  })
})
