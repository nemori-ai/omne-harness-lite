import { describe, expect, it } from 'vitest'
import { createModelChoices, noteOf } from '@omne-harness/model-ui'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const model = (route: string, over: Record<string, unknown> = {}) => ({
  route,
  selectable: true,
  reasons: [],
  credential: 'available',
  input: ['text'],
  output: ['text'],
  ...over,
})

function choicesOver(answer: unknown) {
  const asked: unknown[] = []
  const client = {
    'list-models': async (body: unknown) => {
      asked.push(body)
      if (answer === 'throw') throw new Error('offline')
      return answer
    },
  }
  return { asked, choices: createModelChoices(client as never) }
}

describe('the word said of a model', () => {
  it.each([
    [{ selectable: true, reasons: [], credential: 'available' }, null],
    [{ selectable: true, reasons: [], credential: 'unknown' }, null],
    [{ selectable: true, reasons: [], credential: 'missing' }, '还没填密钥，选了也调不了'],
    [{ selectable: false, reasons: ['modality'], credential: 'available' }, '不能选：不支持文字'],
    [
      { selectable: false, reasons: ['locked', 'scope'], credential: 'missing' },
      '不能选：被锁定、不在你能用的范围里',
    ],
    [{ selectable: false, reasons: [], credential: 'available' }, '现在不能选'],
    [
      {
        selectable: false,
        reasons: ['modality'],
        credential: 'available',
        blocks: [
          { message: 'm-1', block: 'b-1' },
          { message: 'm-2', block: 'b-2' },
        ],
      },
      '不能选：这段会话里有 2 处内容它读不了',
    ],
    [
      { selectable: false, reasons: [], credential: 'available', enabled: false },
      '不能选：没有启用',
    ],
    [
      { selectable: false, reasons: ['locked'], credential: 'available', enabled: false },
      '不能选：没有启用、被锁定',
    ],
  ] as const)('%j is said as %j', (given, said) => {
    expect(noteOf(given as never)).toBe(said)
  })
})

describe('the list of models of a tenant', () => {
  it('asks Model for the tenant, and gives each model with whether it can be picked and a word on it', async () => {
    const { asked, choices } = choicesOver({
      outcome: 'succeeded',
      body: {
        models: [
          model('anthropic/claude-sonnet-5', { reasoningEfforts: ['low', 'xhigh'] }),
          model('openai/gpt-6-sol', { credential: 'missing' }),
          model('locked', { selectable: false, reasons: ['locked'] }),
        ],
      },
    })
    expect(await choices.list(TENANT)).toEqual({
      kind: 'listed',
      choices: [
        {
          route: 'anthropic/claude-sonnet-5',
          selectable: true,
          note: null,
          reasoningEfforts: ['low', 'xhigh'],
        },
        {
          route: 'openai/gpt-6-sol',
          selectable: true,
          note: '还没填密钥，选了也调不了',
          reasoningEfforts: [],
        },
        { route: 'locked', selectable: false, note: '不能选：被锁定', reasoningEfforts: [] },
      ],
    })
    expect(asked).toHaveLength(1)
    expect(JSON.stringify(asked[0])).toContain('org_00000000000000000000000000')
  })

  it('asks for a session when given one, and gives how many of its blocks stop a model', async () => {
    const SESSION = '0123456789abcdef'.repeat(4)
    const blocks = [{ message: 'm-1', block: 'b-1' }]
    const { asked, choices } = choicesOver({
      outcome: 'succeeded',
      body: {
        models: [
          model('text-only', { selectable: false, reasons: ['modality'], blocks }),
          model('anthropic/claude-sonnet-5'),
        ],
      },
    })
    const listed = await choices.list(TENANT, SESSION)
    expect((asked[0] as { session?: string }).session).toBe(SESSION)
    expect(
      listed.kind === 'listed' && listed.choices.map(each => [each.route, each.blocks]),
    ).toEqual([
      ['text-only', 1],
      ['anthropic/claude-sonnet-5', undefined],
    ])
    await choices.list(TENANT)
    expect('session' in (asked[1] as object)).toBe(false)
  })

  it('gives the provider that serves a route where the server said it', async () => {
    const { choices } = choicesOver({
      outcome: 'succeeded',
      body: {
        models: [
          model('openai/gpt-6.3-astra', { provider: 'openrouter' }),
          model('gpt-6.3-astra', { provider: 'openai' }),
          model('older'),
        ],
      },
    })
    const listed = await choices.list(TENANT)
    if (listed.kind !== 'listed') throw new Error(listed.reason)
    expect(listed.choices.map(choice => choice.provider)).toEqual([
      'openrouter',
      'openai',
      undefined,
    ])
    expect(Object.hasOwn(listed.choices[2] ?? {}, 'provider')).toBe(false)
  })

  it('gives the default effort the tenant set for a model, and none where it set none', async () => {
    const { choices } = choicesOver({
      outcome: 'succeeded',
      body: {
        models: [
          model('z-ai/glm-5.3', {
            reasoningEfforts: ['low', 'high'],
            defaultReasoningEffort: 'high',
          }),
          model('z-ai/glm-5.2', { reasoningEfforts: ['high'] }),
        ],
      },
    })
    const listed = await choices.list(TENANT)
    if (listed.kind !== 'listed') throw new Error(listed.reason)
    expect(listed.choices.map(choice => choice.defaultReasoningEffort)).toEqual(['high', undefined])
    expect(Object.hasOwn(listed.choices[1] ?? {}, 'defaultReasoningEffort')).toBe(false)
  })

  it('gives an empty list as an empty list', async () => {
    const { choices } = choicesOver({ outcome: 'succeeded', body: { models: [] } })
    expect(await choices.list(TENANT)).toEqual({ kind: 'listed', choices: [] })
  })

  it.each([
    [{ outcome: 'denied' }, '没有权限看模型的列表'],
    [{ outcome: 'basis-unavailable' }, '模型的列表暂时读不到'],
    [{ outcome: 'protocol-rejected' }, '模型的列表暂时读不到'],
    ['throw', '没有发出去'],
  ] as const)(
    'says a list that was not read is unavailable, never empty: %j',
    async (answer, reason) => {
      const { choices } = choicesOver(answer)
      expect(await choices.list(TENANT)).toEqual({ kind: 'unavailable', reason })
    },
  )

  it('does not ask for a tenant it cannot read', async () => {
    const { asked, choices } = choicesOver({ outcome: 'succeeded', body: { models: [] } })
    expect(await choices.list('not a tenant')).toEqual({
      kind: 'unavailable',
      reason: '认不出现在登录的是谁',
    })
    expect(asked).toEqual([])
  })
})
