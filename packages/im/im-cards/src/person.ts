import { bindingCodeIn } from '@omne-harness/identity'
import type { Person, Somebody } from '@omne-harness/im'
import type { Bindings } from './ports.ts'

const SAYS = {
  bound: '绑上了。往后要你点头的事会送到这里。想解绑，回应用的「IM」页。',
  already: '这个账号已经绑着你了。',
  // Whoever sent it is not told what was wrong with it.
  'not-bound':
    '没绑上。码五分钟内有效，只能用一次。请本人回应用的「IM」页再点一次「绑定」，把新的码发来。',
} as const

/** The person, as the register of the IM asks after them. */
export function createPerson(bindings: Bindings): Person {
  async function binds(tenant: string, who: Somebody, text: string) {
    const code = bindingCodeIn(text)
    const answer = code === undefined ? 'not-bound' : await bindings.bind({ ...who, code })
    if (answer === 'unavailable') return { kind: 'unavailable' } as const
    // The same code may come again after it did its work: what is bound now says so.
    const isOf = await bindings.isOf(tenant, who)
    if (isOf.kind !== 'read') return isOf
    const says = !isOf.value ? 'not-bound' : answer === 'bound' ? 'bound' : 'already'
    return { kind: 'read', value: SAYS[says] } as const
  }
  return {
    isThem: (tenant, who) => bindings.isOf(tenant, who),
    readsAs: async (_tenant, _account, { text }) => ({
      kind: 'read',
      value: bindingCodeIn(text) === undefined ? null : 'binding',
    }),
    takes: (tenant, _word, { who, heard }) => binds(tenant, who, heard.text),
  }
}
