import { describe, expect, it } from 'vitest'
import { judgeApp, type AppFacts, type Exclusion } from '../src/index.ts'
import { appFacts } from '../src/testing.ts'

const web: Exclusion = {
  what: { opens: 'web-addresses' },
  by: 'assembly',
  words: 'Use the other one.',
}
const judged = (facts: Partial<AppFacts>, listed: readonly Exclusion[] = []) => {
  const { class: kind, standing, by } = judgeApp(appFacts('App', facts), listed)
  return [kind, standing, by]
}

describe('judgeApp', () => {
  it.each<[string, Partial<AppFacts>, string, string]>([
    ['one that declares nothing', {}, 'ordinary', 'open'],
    ['one that opens web addresses', { opensWebAddresses: true }, 'web', 'open'],
    [
      'one for developers',
      { category: 'public.app-category.developer-tools' },
      'sensitive',
      'open',
    ],
    ['the system settings', { part: 'settings' }, 'sensitive', 'open'],
    ['one that runs what it is given', { part: 'automation' }, 'sensitive', 'open'],
    ['a terminal', { runsScripts: true }, 'ordinary', 'look-only'],
    ['one for money', { category: 'public.app-category.finance' }, 'ordinary', 'look-only'],
    ['one that gives passwords', { givesPasswords: true }, 'ordinary', 'off-limits'],
    ['the keychain of the system', { part: 'secrets' }, 'ordinary', 'off-limits'],
    ['a question of the system', { part: 'authorization' }, 'ordinary', 'off-limits'],
    ['one of our own', { ours: true }, 'ordinary', 'off-limits'],
  ])('judges %s', (_name, facts, kind, standing) => {
    expect(judged(facts)).toEqual([kind, standing, 'product'])
  })

  it('asks the stricter question of one that is both for developers and opens web addresses', () => {
    const both = { category: 'public.app-category.developer-tools', opensWebAddresses: true }
    expect(judged(both)[0]).toBe('sensitive')
  })

  it('keeps the agent from what was listed, by its key or by what it opens, and says by whom', () => {
    const one: Exclusion = { what: { app: 'key.app' }, by: 'tenant', words: null }
    expect(judged({}, [one])).toEqual(['ordinary', 'off-limits', 'tenant'])
    expect(judged({ opensWebAddresses: true }, [web])).toEqual(['web', 'off-limits', 'assembly'])
    expect(judged({}, [web])).toEqual(['ordinary', 'open', 'product'])
  })

  it('lets the person open what is kept to looking because it is for money, and nothing else', () => {
    const letIn = new Set(['key.app'])
    const standing = (facts: Partial<AppFacts>) => {
      const { standing: now, liftable } = judgeApp(appFacts('App', facts), [], letIn)
      return [now, liftable]
    }
    expect(standing({ category: 'public.app-category.finance' })).toEqual(['open', false])
    expect(standing({ runsScripts: true })).toEqual(['look-only', false])
    expect(standing({ givesPasswords: true })).toEqual(['off-limits', false])
  })

  it('names the product where it and a list both forbid, for nobody can lift that', () => {
    expect(judged({ givesPasswords: true, opensWebAddresses: true }, [web])).toEqual([
      'web',
      'off-limits',
      'product',
    ])
  })
})
