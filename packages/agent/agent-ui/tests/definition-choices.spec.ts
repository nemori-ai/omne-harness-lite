import { describe, expect, it, vi } from 'vitest'
import { createAgentDefinitionChoices } from '../src/model/definition-choices.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const CODING = { name: 'coding', type: 'master', summary: 'Writes code.' } as const
const HELPER = { name: 'assistant', type: 'non-master', summary: 'Answers.' } as const
const EDITOR = { name: 'av-editor', type: 'master', summary: 'Makes films.' } as const
const shown = ({ name, summary }: typeof CODING | typeof EDITOR) => ({ name, summary })

function choicesOver(answer: unknown) {
  const list = vi.fn(async () => {
    if (answer === 'throws') throw new Error('offline')
    return answer
  })
  return {
    list,
    choices: createAgentDefinitionChoices({ 'list-agent-definitions': list } as never),
  }
}

describe('the Agent definitions a tenant can pick from', () => {
  it('reads the list for the tenant at each call and gives the masters alone, in the order given', async () => {
    const { list, choices } = choicesOver({
      outcome: 'succeeded',
      body: { definitions: [HELPER, EDITOR, CODING] },
    })
    expect(await choices.list(TENANT)).toEqual({
      kind: 'listed',
      choices: [shown(EDITOR), shown(CODING)],
    })
    await choices.list(TENANT)
    expect(list).toHaveBeenCalledTimes(2)
    expect(list.mock.calls[0]).toEqual([{ tenant: expect.anything() }])
  })

  it('puts the ones the tenant holds and cannot use last, each with why and no summary', async () => {
    const why = 'the definition broken is not used: its body is refused (summary)'
    const { choices } = choicesOver({
      outcome: 'succeeded',
      body: {
        definitions: [HELPER, CODING],
        unusable: [
          { name: 'broken', reason: why },
          { name: 'faxer', reason: why, type: 'master' as const },
          { name: 'fax-hand', reason: why, type: 'non-master' as const },
        ],
      },
    })
    expect(await choices.list(TENANT)).toEqual({
      kind: 'listed',
      choices: [
        shown(CODING),
        { name: 'broken', summary: '', unusable: why },
        { name: 'faxer', summary: '', unusable: why },
      ],
    })
  })

  it('a tenant that sees none is listed as none', async () => {
    const { choices } = choicesOver({ outcome: 'succeeded', body: { definitions: [] } })
    expect(await choices.list(TENANT)).toEqual({ kind: 'listed', choices: [] })
  })

  it.each([
    [{ outcome: 'denied' }, '没有读这个账户的 Agent 定义的权限'],
    [{ outcome: 'basis-unavailable' }, '现在读不出 Agent 定义'],
    [{ outcome: 'protocol-rejected' }, '服务没有答出 Agent 定义'],
    ['throws', '连不上服务'],
  ])('%j is said as unavailable, never as an empty list', async (answer, reason) => {
    expect(await choicesOver(answer).choices.list(TENANT)).toEqual({ kind: 'unavailable', reason })
  })

  it('a tenant text that does not read is not sent', async () => {
    const { list, choices } = choicesOver({ outcome: 'succeeded', body: { definitions: [] } })
    expect(await choices.list('not a tenant')).toEqual({
      kind: 'unavailable',
      reason: '读不出当前账户',
    })
    expect(list).not.toHaveBeenCalled()
  })
})
