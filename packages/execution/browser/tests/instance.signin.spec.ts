import { describe, expect, it } from 'vitest'
import type { BrowserStep, SignInFacts } from '@omne-harness/execution-environment-contract'
import { createBrowserInstance, DEFAULT_BROWSER_POLICY } from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  secretsFrom,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

const KEPT = 'secret-ref:browser:a2VwdA'
const ONCE = 'secret-ref:human-intervention:b25jZQ'

async function world(path = '/login') {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-17T00:00:00.000Z',
    incarnation: 'signin',
    secrets: secretsFrom({
      [KEPT]: { text: 'kept', destination: FAKE_SITE_ORIGIN, remembered: true },
      [ONCE]: { text: 'once', destination: FAKE_SITE_ORIGIN },
    }),
  })
  const opened = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
  })
  if (opened.kind !== 'done') throw new Error(`open answered ${JSON.stringify(opened)}`)
  const tab = opened.value.tab
  const facts = async (): Promise<Extract<SignInFacts, { kind: 'form' }>> => {
    const answer = await instance.signInFacts('a', { tab })
    if (answer.kind !== 'done' || answer.value.kind !== 'form')
      throw new Error(`facts answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  const act = (steps: readonly BrowserStep[]) => instance.act('a', { tab, steps })
  return { fake, instance, tab, facts, act }
}

describe('the sign-in form of a tab', () => {
  it('is still found by what it holds after remembered values hid both inputs as passwords', async () => {
    const w = await world()
    const before = await w.facts()
    await w.act(
      before.fields.map(field => ({
        do: 'fill',
        on: { by: 'ref', ref: field.ref },
        value: { kind: 'secret', reference: KEPT },
      })),
    )
    const after = await w.facts()
    expect(after.fields.map(field => field.name)).toEqual(['username', 'password'])
    expect(after.rememberedFailed).toBe(true)
  })

  it('counts a value the person gave once as no try of what was remembered', async () => {
    const w = await world()
    const [, password] = (await w.facts()).fields
    await w.act([
      {
        do: 'fill',
        on: { by: 'ref', ref: password?.ref ?? '' },
        value: { kind: 'secret', reference: ONCE },
      },
    ])
    expect((await w.facts()).rememberedFailed).toBe(false)
  })

  it('has no submit button where no button is named to submit, and its own fields only', async () => {
    const w = await world('/form')
    expect(await w.facts()).toMatchObject({ fields: [{ name: 'password' }], submit: null })
  })

  it('is not read from a tab whose browser has ended', async () => {
    const w = await world()
    w.fake.crash()
    await new Promise(resolve => setImmediate(resolve))
    expect(await w.instance.signInFacts('a', { tab: w.tab })).toMatchObject({
      kind: 'rejected',
      reason: 'closed',
    })
  })
})
