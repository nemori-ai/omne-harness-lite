import type { Said } from '@omne-harness/im-contract'
import type { Deps } from './deps.ts'
import { owedOf } from './taking-down.ts'

/** Another conversation answers there by now: what this one still had to pass on, an answer of the person perhaps, is theirs to say. */
export const createLeftBehind = ({ store, clock, wake }: Pick<Deps, 'store' | 'clock' | 'wake'>) =>
  async function leftBehind(tenant: string, { id, session, text }: Said): Promise<void> {
    const opened = await store.opened(tenant, session)
    if (opened.kind !== 'read' || opened.value === null) return
    const read = await store.exchange(tenant, opened.value.exchange)
    if (read.kind !== 'read' || read.value === null) return
    const about = { who: '', text, at: clock.now() }
    await store.write(tenant, { owes: [owedOf('not-passed-on', id, read.value, about)] })
    wake(tenant)
  }
