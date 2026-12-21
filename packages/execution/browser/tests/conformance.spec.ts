import { expect, it } from 'vitest'
import { originRef } from '@omne-harness/execution-environment-contract'
import { runConformanceCase } from '@omne-harness/execution-environment-contract/testing'
import { browserFacilityConformance } from '@omne-harness/browser-contract/testing'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  instanceFacility,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  secretsFrom,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

const SECRET = {
  reference: 'secret-ref:test:aW5zdGFuY2U',
  text: 'hunter2-instance',
}
const REMEMBERED = {
  reference: 'secret-ref:test:a2VwdA',
  text: 'kept-instance',
}

let request = 0
const cases = browserFacilityConformance({
  subject() {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: fake.backend,
      lease: fake.lease,
      policy: { ...DEFAULT_BROWSER_POLICY, waitMs: 10 },
      clock: () => '2026-12-15T00:00:00.000Z',
      incarnation: 'conformance',
      secrets: secretsFrom({
        [SECRET.reference]: { text: SECRET.text, destination: FAKE_SITE_ORIGIN },
        [REMEMBERED.reference]: {
          text: REMEMBERED.text,
          destination: FAKE_SITE_ORIGIN,
          remembered: true,
        },
      }),
    })
    return {
      facility: instanceFacility(instance, 'scope'),
      request: () => ({
        requestId: `request-${String(++request)}`,
        access: { principal: 'someone', tenant: 'tenant' as never },
        origin: originRef('conformance'),
        binding: { kind: 'host_machine' },
      }),
      site: path => `${FAKE_SITE_ORIGIN}${path}`,
      secret: SECRET,
      remembered: REMEMBERED,
      control: {
        async crash() {
          fake.crash()
          await new Promise(resolve => setImmediate(resolve))
        },
      },
      dispose: () => instance.stop(),
    }
  },
})

it.each(cases.map(each => [each.name, each] as const))(
  '%s holds for the instance over the fake backend',
  async (name, each) => {
    expect(await runConformanceCase(each)).toEqual({ name, status: 'pass' })
  },
)
