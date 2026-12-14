// @module-tag slow
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import { testEvidence } from '@omne-harness/agent/testing'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import type { Message } from '@omne-harness/message'
import { fail, succeed } from '@omne-harness/operation-result'
import { openLoop } from './loop-world.ts'
import { TENANT } from './world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const worker = reactLoop()
const seen = { toHuman: true, toModel: true }
const REF: ContentReference = {
  storage: 'media',
  key: 'k-1',
  mediaType: 'audio/wav',
  bytes: '64',
  digest: `sha256:${'a'.repeat(64)}`,
}
const recording = (more: object = {}) =>
  ({
    kind: 'voice',
    id: 'b-voice',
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
} as const

function calling(id: string): ModelScript {
  let asked = 0
  return () =>
    (asked += 1) === 1
      ? { parts: [toolCallBlock(id)], reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }
}

type Prepare = NonNullable<Parameters<typeof openLoop>[2]['representations']>['prepare']
const transcribing: Prepare = async ({ blocks }) =>
  succeed(
    blocks.map(block =>
      'ref' in block && block.snapshot === undefined
        ? ({ ...block, transcript: 'hello there', snapshot: SNAPSHOT } as ContentBlock)
        : block,
    ),
  )

const toolBlocks = (view: readonly Message[]) =>
  view.flatMap(message => (message.role === 'tool' ? message.blocks : []))

async function adopted(content: readonly ContentBlock[], prepare?: Prepare) {
  const port = prepare === undefined ? undefined : { prepare: vi.fn(prepare) }
  const w = await openLoop(worlds, worker, {
    model: calling('call-listen'),
    tool: () => ({ content }),
    ...(port === undefined ? {} : { representations: port }),
  })
  w.admission.always(async () =>
    succeed({ kind: 'allow', evidence: testEvidence('admission/allow') }),
  )
  await w.createSession(`loop-adopted-${content.length}-${port === undefined}`)
  await w.accept('in-1', 'listen to it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  return { blocks: toolBlocks(await w.modelView()), port }
}

// Agent SPEC: a tool result's media gets its representation before the message is written (formal.md T2, C7).
describe('a tool result whose media the next model does not take as it is', () => {
  it('goes into history with the representation the adoption port made, asked with the model chosen now', async () => {
    const { blocks, port } = await adopted(
      [replyText('heard', 'the recording'), recording()],
      transcribing,
    )
    expect(blocks).toContainEqual({
      ...recording(),
      transcript: 'hello there',
      snapshot: SNAPSHOT,
    })
    expect(port?.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant: TENANT,
        capability: { input: ['text'], fileTypes: [] },
        signal: expect.any(AbortSignal) as unknown,
      }),
    )
  })

  it('goes in as it came when every medium of it has its snapshot already, without asking the port', async () => {
    const done = recording({ snapshot: SNAPSHOT, transcript: 'hi' })
    const { blocks, port } = await adopted([done], transcribing)
    expect(blocks).toContainEqual(done)
    expect(port?.prepare).not.toHaveBeenCalled()
  })

  it('goes in as it came in an assembly without the adoption port', async () => {
    const { blocks } = await adopted([recording()])
    expect(blocks).toContainEqual(recording())
  })

  it('waits when the model to adopt it for cannot be chosen just then, and adopts it once it can', async () => {
    const port = { prepare: vi.fn(transcribing) }
    const w = await openLoop(worlds, worker, {
      model: calling('call-listen'),
      tool: () => {
        w.selection.once(async () =>
          fail({ kind: 'unavailable', owner: 'modelSelection', diagnostic: 'not now' }),
        )
        return { content: [recording()] }
      },
      representations: port,
    })
    w.admission.always(async () =>
      succeed({ kind: 'allow', evidence: testEvidence('admission/allow') }),
    )
    await w.createSession('loop-adopted-after-a-wait')
    await w.accept('in-1', 'listen to it')
    await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
    expect(toolBlocks(await w.modelView())).toContainEqual({
      ...recording(),
      transcript: 'hello there',
      snapshot: SNAPSHOT,
    })
    expect(port.prepare).toHaveBeenCalled()
  })
})
