import type { ReviewSubject } from '@omne-harness/authorization'
import { toldOf, type Answer, type Outcome, type Raised } from '@omne-harness/guardian-contract'
import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { actionReviewer } from '../src/reviewer.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
const TENANT = tenant(organization.value, account.value)
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('the test tenant has no text')

const subject: ReviewSubject = {
  tenant: TENANT,
  session: 'session-1',
  raising: 'run-1/action-1',
  gate: { capability: 'tool.Shell', key: 'tool.host' },
  title: '在宿主机上执行',
  tool: 'Shell',
  command: 'execute',
  arguments: '{"script":"git push"}',
  target: 'host',
  where: 'host',
}
const answering = (answer: Answer) => {
  const raised: Raised[] = []
  const reviewer = actionReviewer(() => ({
    async review(given) {
      raised.push(given)
      return answer
    },
  }))
  return { reviewer, raised }
}
const settled = (outcome: Outcome, id: string | null = 'review-1'): Answer => ({
  kind: 'settled',
  told: { id, outcome, said: toldOf(outcome) },
})
const judged = (conclusion: 'pass' | 'hold' | 'to-person'): Outcome => ({
  kind: 'judged',
  risk: 'high',
  basis: 'explicit',
  conclusion,
})

describe('the one who looks, as identity asks for it', () => {
  it('is given the call as it was raised, or the destination of a command that runs', async () => {
    const { reviewer, raised } = answering(settled(judged('pass')))
    await reviewer.review(subject)
    const running = 'npm install'
    await reviewer.review({ ...subject, target: 'evil.example:443', running, declared: 'grave' })
    const at = { tenant: encoded.value, session: 'session-1' }
    const same = { at, raising: 'run-1/action-1', where: 'host', title: '在宿主机上执行' }
    expect(raised).toEqual([
      {
        ...same,
        doing: {
          kind: 'call',
          tool: 'Shell',
          command: 'execute',
          arguments: { script: 'git push' },
        },
      },
      {
        ...same,
        declared: 'grave',
        doing: { kind: 'connection', to: 'evil.example:443', running },
      },
    ])
  })

  it('answers what the review came to, with the record of it and the words of the program', async () => {
    for (const conclusion of ['pass', 'hold', 'to-person'] as const) {
      const outcome = judged(conclusion)
      const answer = await answering(settled(outcome)).reviewer.review(subject)
      const record = {
        owner: '@omne-harness/guardian',
        record: 'review-1',
        revision: '1',
        digest: 'review-1',
      }
      expect(answer).toEqual({
        kind: 'settled',
        fact: { kind: conclusion, record, said: toldOf(outcome) },
      })
    }
    const unasked = await answering(
      settled({ kind: 'unasked', why: 'raised-again' }),
    ).reviewer.review(subject)
    expect(unasked).toMatchObject({ fact: { kind: 'to-person' } })
  })

  it('has not reviewed where nobody did, where nothing was kept of it, and while whoever does is away', async () => {
    const late = await answering(
      settled({ kind: 'not-reviewed', why: 'time-ran-out' }),
    ).reviewer.review(subject)
    expect(late).toMatchObject({ fact: { kind: 'not-reviewed', why: 'time-ran-out' } })
    const unkept = await answering(settled(judged('pass'), null)).reviewer.review(subject)
    expect(unkept).toMatchObject({ fact: { kind: 'not-reviewed', why: 'reviews-not-readable' } })
    const away = await actionReviewer(() => undefined).review(subject)
    expect(away).toMatchObject({ fact: { kind: 'not-reviewed', why: 'reviewer-gone' } })
  })

  it('is still looking for as long as the review is', async () => {
    const promise = Promise.resolve()
    const { reviewer } = answering({ kind: 'reviewing', settled: promise })
    expect(await reviewer.review(subject)).toEqual({ kind: 'reviewing', settled: promise })
  })
})
