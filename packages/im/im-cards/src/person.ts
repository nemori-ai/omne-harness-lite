import { bindingCodeIn } from '@omne-harness/identity'
import type { DeskOn, PersonDesk, Somebody } from '@omne-harness/im'
import { createDesk, type Desk, type DeskDeps } from './desk.ts'

const SAYS = {
  bound: '绑上了。往后要你点头的事会送到这里。想解绑，回应用的「IM」页。',
  already: '这个账号已经绑着你了。',
  // Whoever sent it is not told what was wrong with it.
  'not-bound':
    '没绑上。码五分钟内有效，只能用一次。请本人回应用的「IM」页再点一次「绑定」，把新的码发来。',
} as const
const keyOf = (tenant: string, account: string): string => JSON.stringify([tenant, account])

/** The person, as the register of the IM asks after them, and the desk on each account where they can be known. */
export function createPerson(deps: DeskDeps): PersonDesk {
  const { bindings } = deps
  const desks = new Map<string, Desk>()
  const deskOf = (tenant: string, account: string) => desks.get(keyOf(tenant, account))

  async function binds(tenant: string, account: string, who: Somebody, text: string) {
    const code = bindingCodeIn(text)
    const answer = code === undefined ? 'not-bound' : await bindings.bind({ ...who, code })
    if (answer === 'unavailable') return { kind: 'unavailable' } as const
    // The same code may come again after it did its work: what is bound now says so.
    const isOf = await bindings.isOf(tenant, who)
    if (isOf.kind !== 'read') return isOf
    if (answer === 'bound') deskOf(tenant, account)?.soon()
    const says = !isOf.value ? 'not-bound' : answer === 'bound' ? 'bound' : 'already'
    return { kind: 'read', value: SAYS[says] } as const
  }

  return {
    isThem: (tenant, who) => bindings.isOf(tenant, who),
    async readsAs(tenant, account, { text, quotes }) {
      if (bindingCodeIn(text) !== undefined) return { kind: 'read', value: 'binding' }
      const desk = deskOf(tenant, account)
      if (quotes === null) return { kind: 'read', value: null }
      if (desk === undefined) return { kind: 'unavailable' }
      const isShown = await desk.isShown(quotes)
      return isShown.kind === 'read'
        ? { kind: 'read', value: isShown.value ? 'card' : null }
        : isShown
    },
    async takes(tenant, word, { account, who, heard }) {
      if (word === 'binding') return binds(tenant, account, who, heard.text)
      await deskOf(tenant, account)?.replied(who.account, heard.quotes ?? '', heard.text)
      return { kind: 'read', value: null }
    },
    opens(tenant: string, on: DeskOn) {
      const desk = createDesk(deps, tenant, on)
      const key = keyOf(tenant, on.use.account)
      desks.set(key, desk)
      return async () => {
        if (desks.get(key) === desk) desks.delete(key)
        await desk.close()
      }
    },
    async asks(tenant, account) {
      return (await deskOf(tenant, account)?.asks()) ?? { kind: 'read', value: [] }
    },
    async pressed(tenant, { use }, press) {
      const desk = deskOf(tenant, use.account)
      // Linked a moment ago or let go now: it is not taken, and the platform says so to whoever pressed.
      if (desk === undefined) throw new Error('the cards are not at hand here')
      await desk.pressed(press)
    },
  }
}
