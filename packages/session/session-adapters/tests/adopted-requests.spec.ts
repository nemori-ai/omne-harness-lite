import { describe, expect, it } from 'vitest'
import {
  createPolicySessionAccessCheck,
  evidence,
  memoryAccess,
  type SessionAccessScript,
} from '@omne-harness/session-contract/testing'
import type { AdoptedRead, AdoptedScope, Forked } from '../src/cordis/adopted-in.ts'
import { adoptedRequestsOf } from '../src/cordis/adopted-requests.ts'

const child = memoryAccess('tester', 'child-session')
const parent = memoryAccess('tester', 'parent-session').session
const PART = {
  order: '7',
  execution: 'exe_parent',
  reference: 'ref',
  fixed: evidence('fixed'),
  coverage: null,
  schema: { owner: 'tests', name: 'request', revision: '1', digest: 'schema' },
  record: {},
}

function requestsOver(
  answer: (scope: AdoptedScope) => AdoptedRead | Forked,
  decision: SessionAccessScript = { kind: 'allowed', evidence: evidence('allowed') },
) {
  const asked: AdoptedScope[] = []
  const check = createPolicySessionAccessCheck<string>(() => decision)
  const requests = adoptedRequestsOf<string>({
    stopped: () => false,
    sessionAccessCheck: check,
    journals: {
      readAdopted: async scope => (asked.push(scope), answer(scope)),
      readRequestChoices: async () => ({ kind: 'value', value: null }),
    },
  })
  const read = () =>
    requests.readAdoptedRequest({ access: child, session: child.session, inherited: true })
  return { read, asked, checked: () => check.controls.asked() }
}

describe('the request a forked session continues', () => {
  const at = (call: string | null): Forked => ({
    kind: 'forked',
    source: parent,
    epoch: 'epoch:0',
    reply: '4',
    previous: '2',
    call,
  })
  const over =
    (fork: Forked) =>
    (scope: AdoptedScope): AdoptedRead | Forked =>
      scope.inherited === true ? fork : { kind: 'value', value: PART }

  it('is read under the access to the forked session, in the session it was forked from', async () => {
    const { read, asked, checked } = requestsOver(over(at('mcall_1')))
    expect(await read()).toEqual({ kind: 'value', value: PART })
    expect(asked).toEqual([
      { tenant: child.tenant, session: child.session, reference: undefined, inherited: true },
      { tenant: child.tenant, session: parent, call: 'mcall_1' },
    ])
    expect(checked().map(request => request.target)).toEqual([
      { kind: 'session', session: child.session },
    ])
  })

  it('is asked for by the point of the fork when the reply there names no call', async () => {
    const { read, asked } = requestsOver(over(at(null)))
    expect(await read()).toEqual({ kind: 'value', value: PART })
    expect(asked.at(-1)).toEqual({
      tenant: child.tenant,
      session: parent,
      point: { epoch: 'epoch:0', reply: '4', previous: '2' },
    })
  })

  it('is null for a session that was not forked, and nothing is read when its access is denied', async () => {
    const none = requestsOver(() => ({ kind: 'value', value: null }))
    expect(await none.read()).toEqual({ kind: 'value', value: null })
    expect(none.asked).toHaveLength(1)
    const denied = requestsOver(() => ({ kind: 'value', value: PART }), { kind: 'denied' })
    expect(await denied.read()).toEqual({ kind: 'denied' })
    expect(denied.asked).toEqual([])
  })
})
