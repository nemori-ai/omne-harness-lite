import { createPluginContribution, type PointQuestions } from '@omne-harness/plugin-access'
import { describe, expect, it } from 'vitest'
import { fixtureLogin, loginIdentity } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const signal = new AbortController().signal
const BODY = { tenant: ALICE.tenant, command: 'show', params: { kind: 'object', entries: [] } }

type Principals = Parameters<typeof createPluginContribution>[0]['principals']
const acting: Principals = { actingFor: async () => ({ ok: { name: 'alice' } as never }) }

function ask(questions: PointQuestions | undefined, principals = acting) {
  const { operations } = createPluginContribution({
    principals,
    source: {} as never,
    reports: {} as never,
    data: {} as never,
    ...(questions !== undefined && { questions }),
  })
  return operations['ask-points'](
    { principal: loginIdentity(ALICE), messageId: 'm-1', signal } as never,
    BODY as never,
  )
}

describe('ask-points', () => {
  it('hands the question over for the tenant the login acts for, and gives back the words as they are', async () => {
    const asked: unknown[] = []
    const said = await ask({
      ask: async (asker, question) => {
        asked.push([asker, question])
        return { kind: 'said', text: 'done show\n  as is ' }
      },
    })
    expect(said).toEqual({ outcome: 'succeeded', body: { text: 'done show\n  as is ' } })
    expect(asked).toEqual([
      [
        { principal: { name: 'alice' }, tenant: ALICE.tenantText },
        { command: 'show', params: BODY.params },
      ],
    ])
  })

  it('says a refusal in its words, and that nothing could be read as having no basis', async () => {
    expect(await ask({ ask: async () => ({ kind: 'refused', text: 'no such point' }) })).toEqual({
      outcome: 'invalid',
      body: { text: 'no such point' },
    })
    const without = { outcome: 'basis-unavailable' }
    expect(await ask({ ask: async () => ({ kind: 'unavailable' }) })).toEqual(without)
    expect(await ask({ ask: () => Promise.reject(new Error('gone')) })).toEqual(without)
    expect(await ask(undefined)).toEqual(without)
  })

  it.each(['denied', 'basis-unavailable'] as const)(
    'a login that is answered %s asks nothing',
    async refused => {
      let asked = 0
      const answer = await ask(
        {
          ask: async () => {
            asked += 1
            return { kind: 'said', text: '' }
          },
        },
        { actingFor: async () => ({ refused }) },
      )
      expect([answer, asked]).toEqual([{ outcome: refused }, 0])
    },
  )
})
