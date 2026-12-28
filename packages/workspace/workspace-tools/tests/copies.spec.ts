import { readJsonText } from '@omne-harness/json-text'
import { createIndependentToolScope } from '@omne-harness/tool'
import {
  callFailureText,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  answerIsolatedCopies,
  attachIsolatedCopies,
  COPIES_REFUSALS,
  copiesCommandNames,
  copiesParameterCodec,
  createIsolatedCopiesAuthor,
  isolatedCopiesOf,
  isolatedCopiesToolModule,
  type BoundIsolatedCopies,
  type CopiesAnswer,
  type CopiesAsked,
} from '@omne-harness/workspace-tools'
import { describe, expect, it } from 'vitest'

function json(value: unknown) {
  const limits = {
    maxBytes: 4096,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 1024,
    maxNumberLength: 32,
  }
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}
function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}

const parse = (command: (typeof copiesCommandNames)[number], params: unknown) => {
  const text = JSON.stringify(params)
  return copiesParameterCodec(command).parse({ original: text, effective: text, complete: true })
}
async function run(asked: CopiesAsked, bound?: BoundIsolatedCopies) {
  const at = bound === undefined ? scope() : attachIsolatedCopies(scope(), bound)
  const answer = await answerIsolatedCopies(asked, at.context)
  return 'failure' in answer ? callFailureText('IsolatedCopies', answer.failure) : answer.ok
}
const UNDO: CopiesAsked = { command: 'undo', params: { landing: 'landing-1' } }

describe('the tool an agent steers its copies with', () => {
  it('is one declaration, whose commands that only read say so', () => {
    const created = createIsolatedCopiesAuthor(json({ resultMaxBytes: 65536 }))
    if ('failure' in created) throw new Error(JSON.stringify(created.failure))
    const asset = { name: 'IsolatedCopies', adoption: isolatedCopiesToolModule.executor }
    const definition = deriveDefinition({ asset, requiredCapabilities: [] }, created.ok.facts)
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    expect('failure' in createIsolatedCopiesAuthor(json({ resultMaxBytes: 1 }))).toBe(true)
  })

  it('takes one copy or one landing to show, and a reason wherever one is asked for', () => {
    expect(parse('show', { copy: 'wsi_1' })).toHaveProperty('ok')
    expect(parse('show', {})).toHaveProperty('failure')
    expect(parse('show', { copy: 'wsi_1', landing: 'landing-1' })).toHaveProperty('failure')
    expect(parse('put_off', { reason: '  ' })).toHaveProperty('failure')
    expect(parse('put_off', { reason: 'waits' })).toHaveProperty('ok')
    expect(parse('status', { all: true })).toHaveProperty('failure')
  })

  it('answers what the session has, and says so where copies are not set up', async () => {
    const asked: CopiesAsked[] = []
    const bound: BoundIsolatedCopies = async each => {
      asked.push(each)
      return { kind: 'done', value: { stands: 'undone' } }
    }
    expect(await run(UNDO, bound)).toBe('done IsolatedCopies undo\n{"stands":"undone"}')
    expect(asked).toEqual([UNDO])
    expect(await run(UNDO)).toContain('copies are not set up for this session')
    const help = await answerIsolatedCopies({ command: 'help', params: {} }, scope().context)
    expect(JSON.stringify(help)).toMatch(/put_off \{reason\}.*undo \{landing\}/su)
  })

  it('tells what is not known apart from what was not done', async () => {
    const lost: BoundIsolatedCopies = () => Promise.reject(new Error('gone'))
    expect(await run(UNDO, lost)).toContain('is not known')
    expect(await run({ command: 'status', params: {} }, lost)).toContain('Nothing was done')
  })

  it('has words of its own for every refusal', async () => {
    const told = new Set<string>()
    for (const reason of COPIES_REFUSALS) {
      const refused: CopiesAnswer = { kind: 'refused', reason, detail: '8' }
      told.add(await run(UNDO, async () => refused))
    }
    expect(told.size).toBe(COPIES_REFUSALS.length)
  })

  it('knows nothing of a call that is over', async () => {
    const at = attachIsolatedCopies(scope(), async () => ({ kind: 'done', value: {} }))
    expect(isolatedCopiesOf(at.context)).toBeDefined()
    await at.finish('completed' as never)
    expect(isolatedCopiesOf(at.context)).toBeUndefined()
  })
})
