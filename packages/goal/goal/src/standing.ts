import { goalKey, isImpliedKey, sessionOfKey, type GoalStanding } from '@omne-harness/goal-contract'
import type { GoalStore } from './store.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const

/** What other domains may know of goals. The goal a round implies is nobody's to be told. */
export function createStanding(store: GoalStore): GoalStanding {
  return {
    async of(tenant, session) {
      const [examined, own] = await Promise.all([
        store.examinedBy(tenant, session),
        store.latest(tenant, goalKey(session)),
      ])
      if (examined.kind === 'unavailable' || own.kind === 'unavailable') return UNAVAILABLE
      return { kind: 'read', value: { examines: examined.value !== null, has: own.value !== null } }
    },

    async standings(tenant) {
      const live = await store.live(tenant)
      if (live.kind === 'unavailable') return live
      const drives = live.value.filter(({ key, active }) => active && !isImpliedKey(key))
      const value = {
        drives: drives.map(({ key }) => sessionOfKey(key)),
        examiners: live.value.flatMap(({ examiner }) => (examiner === null ? [] : [examiner])),
      }
      return { kind: 'read', value }
    },
  }
}
