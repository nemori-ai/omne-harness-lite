import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionCommand, SessionFailure } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { toldOnceListed } from '../../../src/rows/session-storage/told-once-listed.ts'
import { TENANT_A, textOf } from '../storage/fixtures/tree.ts'

const at = { tenant: TENANT_A, session: 'ses-1', operation: 'op-1' }
const command = (kind: string, input: object = {}) =>
  ({ kind, input: { ...at, ...input } }) as unknown as SessionCommand
const unavailable = (diagnostic: string): Outcome<never, SessionFailure> =>
  fail({ kind: 'unavailable', owner: 'test', diagnostic })

async function told(of: SessionCommand, answer: Outcome<string, SessionFailure>, holds = true) {
  const asked: string[] = []
  const listed = async (tenant: string, session: string) => {
    asked.push(`${tenant}/${session}`)
    return holds
  }
  return { answer: await toldOnceListed(of, answer, listed, unavailable), asked }
}

const DECIDED_ON = [
  ['a creation', command('create')],
  ['a selected resource', command('change', { declaration: { kind: 'workspace' } })],
  ['a session taken out of the archive', command('control', { intent: { kind: 'unarchive' } })],
] as const

describe('a command that changes who uses what', () => {
  it.each(DECIDED_ON)('%s is answered once the tenant lists it', async (_, of) => {
    const { answer, asked } = await told(of, succeed('done'))
    expect(answer).toEqual(succeed('done'))
    expect(asked).toEqual([`${textOf(TENANT_A)}/ses-1`])
  })

  it.each(DECIDED_ON)('%s the list lost is not told as done', async (_, of) => {
    expect((await told(of, succeed('done'), false)).answer).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('one that was refused keeps its refusal, and the list is not asked', async () => {
    const refused = fail<SessionFailure>({ kind: 'denied' } as SessionFailure)
    expect(await told(DECIDED_ON[1][1], refused)).toEqual({ answer: refused, asked: [] })
  })
})

it.each([
  ['a title', command('change', { declaration: { kind: 'title' } })],
  ['an archiving', command('control', { intent: { kind: 'archive' } })],
  ['an input', command('accept')],
])('%s is answered without waiting for the list', async (_, of) => {
  expect(await told(of, succeed('done'), false)).toEqual({ answer: succeed('done'), asked: [] })
})
