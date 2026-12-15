import { expect, it } from 'vitest'
import {
  originRef,
  type BrowserFacility,
  type FacilityResult,
} from '@omne-harness/execution-environment-contract'
import {
  browserFacilityConformance,
  runConformanceCase,
} from '@omne-harness/execution-environment-contract/testing'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserInstance,
  type InstanceAnswer,
} from '@omne-harness/browser'
import { createFakeBrowserBackend, FAKE_SITE_ORIGIN } from '@omne-harness/browser/testing'

const as = <T>(requestId: string, answer: InstanceAnswer<T>): FacilityResult<T> =>
  answer.kind === 'done'
    ? { kind: 'done', requestId, value: answer.value }
    : answer.kind === 'rejected'
      ? { kind: 'rejected', requestId, reason: answer.reason }
      : { kind: 'unknown', requestId }

/** The instance seen through the facility contract, for one scope. */
function facilityOf(instance: BrowserInstance, scope: string): BrowserFacility<unknown> {
  return {
    open: async ({ requestId, tab, destination }) =>
      as(requestId, await instance.open(scope, { tab, destination })),
    find: async ({ requestId, tab, query, role }) =>
      as(requestId, await instance.find(scope, { tab, query, role })),
    read: async ({ requestId, tab, what, scope: within, cursor }) =>
      as(requestId, await instance.read(scope, { tab, what, scope: within, cursor })),
    act: async ({ requestId, tab, steps }) =>
      as(requestId, await instance.act(scope, { tab, steps })),
    shot: async ({ requestId, tab, scope: within }) =>
      as(requestId, await instance.shot(scope, { tab, scope: within })),
    tabs: async ({ requestId, close }) => as(requestId, await instance.tabs(scope, { close })),
  }
}

let request = 0
const cases = browserFacilityConformance({
  subject() {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      backend: fake.backend,
      lease: fake.lease,
      policy: { ...DEFAULT_BROWSER_POLICY, waitMs: 10 },
      clock: () => '2026-12-15T00:00:00.000Z',
    })
    return {
      facility: facilityOf(instance, 'scope'),
      request: () => ({
        requestId: `request-${String(++request)}`,
        access: { principal: 'someone', tenant: 'tenant' as never },
        origin: originRef('conformance'),
        binding: { kind: 'host_machine' },
      }),
      site: path => `${FAKE_SITE_ORIGIN}${path}`,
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
