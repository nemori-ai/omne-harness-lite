import { describe, expect, it } from 'vitest'
import { ABSENCES, limitOf, type Refusal } from '../src/index.ts'

const app = { key: 'k', name: 'Notes', class: 'ordinary' } as const
/** One of every reason: a reason added to the union and not here does not compile. */
const EVERY: { readonly [W in Refusal['why']]: Extract<Refusal, { why: W }> } = {
  'no-such-app': { why: 'no-such-app', near: [] },
  'many-apps': { why: 'many-apps', apps: [app] },
  'many-windows': { why: 'many-windows', windows: [] },
  'other-class': { why: 'other-class', app },
  'other-site': { why: 'other-site', site: null },
  'off-limits': { why: 'off-limits', by: 'product', words: null },
  'not-running-and-not-started': { why: 'not-running-and-not-started', liftable: true },
  'person-here': { why: 'person-here' },
  'no-window': { why: 'no-window' },
  'not-on-screen': { why: 'not-on-screen' },
  'not-answering': { why: 'not-answering' },
  'passwords-unsure': { why: 'passwords-unsure' },
  closed: { why: 'closed' },
  stale: { why: 'stale' },
  'needs-permission': { why: 'needs-permission', missing: ['accessibility'] },
  'app-withheld': { why: 'app-withheld' },
  held: { why: 'held' },
  'too-many-windows': { why: 'too-many-windows' },
  busy: { why: 'busy', with: 'others' },
  'look-first': { why: 'look-first' },
  'look-only': { why: 'look-only', liftable: false },
  'no-such-file': { why: 'no-such-file' },
  'runs-when-opened': { why: 'runs-when-opened' },
  'no-quiet-way': { why: 'no-quiet-way' },
  'not-tried-by-sight': { why: 'not-tried-by-sight' },
  'cut-off': { why: 'cut-off' },
  locked: { why: 'locked', what: 'all' },
  'with-person': { why: 'with-person', token: null, window: null },
  away: { why: 'away', because: 'locked' },
}

describe('limitOf', () => {
  it.each(Object.values(EVERY))('says who keeps the agent from it: $why', refusal => {
    expect(limitOf(refusal)).toMatchSnapshot()
  })

  it.each(ABSENCES)('says who can end an absence: %s', because => {
    expect(limitOf({ why: 'away', because })).toMatchSnapshot()
  })

  it('lets the person lift what is only looked at because it is for money', () => {
    expect(limitOf({ why: 'look-only', liftable: true })).toEqual({
      by: 'product',
      changeable: true,
    })
  })

  it('never lets anybody lift what the product forbids, and lets the tenant lift what it or the assembly listed', () => {
    const limits = (['product', 'assembly', 'tenant'] as const).map(by =>
      limitOf({ why: 'off-limits', by, words: 'Use something else.' }),
    )
    expect(limits).toEqual([
      { by: 'product', changeable: false },
      { by: 'assembly', changeable: true },
      { by: 'tenant', changeable: true },
    ])
  })
})
