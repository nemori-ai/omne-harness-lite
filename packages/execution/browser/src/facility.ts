import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import type { BrowserFacility } from '@omne-harness/browser-contract'
import type { BrowserInstance, InstanceAnswer } from './instance-types.ts'

export const facilityResultOf = <T>(
  requestId: string,
  answer: InstanceAnswer<T>,
): FacilityResult<T> =>
  answer.kind === 'done'
    ? { kind: 'done', requestId, value: answer.value }
    : answer.kind === 'rejected'
      ? { kind: 'rejected', requestId, reason: answer.reason }
      : { kind: 'unknown', requestId }

/** The instance seen through the facility contract, for one scope, where the instance lives. */
export function instanceFacility(
  instance: BrowserInstance,
  scope: string,
): BrowserFacility<unknown> {
  return {
    open: async ({ requestId, tab, destination }) =>
      facilityResultOf(requestId, await instance.open(scope, { tab, destination })),
    find: async ({ requestId, tab, query, role }) =>
      facilityResultOf(requestId, await instance.find(scope, { tab, query, role })),
    read: async ({ requestId, tab, what, scope: within, cursor, limit }) =>
      facilityResultOf(
        requestId,
        await instance.read(scope, {
          tab,
          what,
          scope: within,
          cursor,
          ...(limit === undefined ? {} : { limit }),
        }),
      ),
    act: async ({ requestId, tab, steps, expect }) =>
      facilityResultOf(
        requestId,
        await instance.act(scope, { tab, steps, ...(expect === undefined ? {} : { expect }) }),
      ),
    shot: async ({ requestId, tab, scope: within, longSide }) =>
      facilityResultOf(requestId, await instance.shot(scope, { tab, scope: within, longSide })),
    tabs: async ({ requestId, close }) =>
      facilityResultOf(requestId, await instance.tabs(scope, { close })),
    give: async ({ requestId, tab, token, returnAfterMs }) =>
      facilityResultOf(requestId, await instance.give(scope, { tab, token, returnAfterMs })),
    takeBack: async ({ requestId, tab, token, answered }) =>
      facilityResultOf(requestId, await instance.takeBack(scope, { tab, token, answered })),
    signInFacts: async ({ requestId, tab }) =>
      facilityResultOf(requestId, await instance.signInFacts(scope, { tab })),
  }
}
