import { appFacts, scriptedDesktop, scriptedEyes, seen } from '@omne-harness/computer/testing'
import { describe } from 'vitest'
import { keepsToThePort } from './conformance.ts'

describe('the scripted eyes', () => {
  keepsToThePort(async () => {
    const windowOf = (id: string) => ({
      id,
      title: 'Plan',
      elements: [seen('a', 'static text', 'Twin')],
    })
    const app = { facts: appFacts('Notes'), run: 'notes#1', windows: [windowOf('1')] }
    return {
      eyes: scriptedEyes(scriptedDesktop([app])),
      key: app.facts.key,
      words: 'Twin',
      async reopen() {
        app.windows = [windowOf('2')]
      },
    }
  })
})
