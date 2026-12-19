import { describe, expect, it } from 'vitest'
import { succeed, fail } from '@omne-harness/operation-result'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type { SessionFacts } from '../../../src/entry/meta-capabilities.ts'
import type { SessionScopeOwnership } from '../../../src/entry/session-scope-source.ts'
import type { RememberedSecrets } from '../../../src/rows/execution-host/remembered-secrets.ts'
import { browserKeeping } from '../../../src/rows/tool-bindings/browser.ts'
import { fixtureTenant } from '../../entry/support.ts'

const SITE = 'https://shop.example.com'
const ONCE = 'secret-ref:human-intervention:b25jZQ'
const tenant = fixtureTenant('a')
const decoded = decodeScopeRef({ ref: 'scope-1' })
if ('failure' in decoded) throw new Error('scope fixture')
const SCOPE = decoded.ok
const bound: SessionScopeOwnership = {
  kind: 'bound',
  tenant,
  session: 'ses_1' as SessionId,
  generation: 'g',
}
const attended: SessionFacts = {
  attendance: 'attended',
  humanInteraction: true,
  child: false,
  deepest: false,
}

function world(
  options: Readonly<{
    owner?: SessionScopeOwnership
    facts?: SessionFacts | 'unreadable'
    taken?: 'secret' | 'refused'
    written?: 'written' | 'not-written' | 'unconfirmed'
  }> = {},
) {
  const put: unknown[] = []
  const asked: unknown[] = []
  const remembered: RememberedSecrets = {
    names: async () => [],
    put: async (origin, name, text) => {
      put.push([origin, name, text])
      return options.written ?? 'written'
    },
    take: async () => ({ kind: 'refused', reason: 'no-secret' }),
    entries: async () => [],
    replace: async () => 'not-found',
    remove: async () => 'not-found',
  }
  const port = browserKeeping({
    tenant,
    principal: 'someone',
    scope: SCOPE,
    remembered,
    forms: async input => {
      asked.push(input)
      return options.taken === 'refused'
        ? { kind: 'refused', reason: 'no-secret' }
        : { kind: 'secret', text: 'given-pass', remembered: false }
    },
    owners: { lookup: async () => options.owner ?? bound },
    interaction: async () =>
      options.facts === 'unreadable' ? fail('unreadable') : succeed(options.facts ?? attended),
  })
  return { port, put, asked }
}

describe('what a Browser call keeps for sign-ins', () => {
  it('keeps a text as given and a one-time reference by the value taken for the site', async () => {
    const w = world()
    expect(
      await w.port.remember(SITE, [
        { name: 'username', value: { kind: 'text', text: 'ada' } },
        { name: 'password', value: { kind: 'secret', reference: ONCE } },
      ]),
    ).toBe('remembered')
    expect(w.asked).toEqual([{ scope: 'scope-1', body: 'b25jZQ', destination: SITE }])
    expect(w.put).toEqual([
      [SITE, 'username', 'ada'],
      [SITE, 'password', 'given-pass'],
    ])
  })

  it('remembers nothing more once a value cannot be taken or written, and says so', async () => {
    expect(
      await world({ taken: 'refused' }).port.remember(SITE, [
        { name: 'password', value: { kind: 'secret', reference: ONCE } },
      ]),
    ).toBe('not-remembered')
    expect(
      await world().port.remember(SITE, [
        { name: 'password', value: { kind: 'secret', reference: 'secret-ref:browser:cGFzcw' } },
      ]),
    ).toBe('not-remembered')
    for (const written of ['not-written', 'unconfirmed'] as const)
      expect(
        await world({ written }).port.remember(SITE, [
          { name: 'username', value: { kind: 'text', text: 'ada' } },
        ]),
      ).toBe('not-remembered')
  })

  it('says a person can be asked only where the session of the scope publishes that one answers', async () => {
    expect(await world().port.personAnswers()).toBe('can-ask')
    expect(
      await world({ facts: { ...attended, humanInteraction: false } }).port.personAnswers(),
    ).toBe('cannot-ask')
    expect(await world({ owner: { kind: 'unbound' } }).port.personAnswers()).toBe('cannot-ask')
    expect(
      await world({ owner: { ...bound, tenant: fixtureTenant('b') } }).port.personAnswers(),
    ).toBe('cannot-ask')
  })

  it('says it cannot tell, not that nobody answers, when the owner or the facts cannot be read', async () => {
    expect(await world({ facts: 'unreadable' }).port.personAnswers()).toBe('unavailable')
    for (const kind of ['unavailable', 'unknown'] as const)
      expect(await world({ owner: { kind } }).port.personAnswers()).toBe('unavailable')
  })
})
