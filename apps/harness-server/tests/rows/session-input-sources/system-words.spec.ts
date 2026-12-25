import {
  inputSourceName,
  sourceRequestIdentities,
  type RoutedInput,
  type SessionId,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  systemWords,
  type SystemWord,
  type SystemWordDeps,
} from '../../../src/rows/session-input-sources/system-words.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const id = (text: string) => text as SessionId
const SOURCE = inputSourceName('browser.notice')
const word = (wakes: boolean): SystemWord => ({
  scope: 'scope-1',
  name: 'notice-1',
  source: SOURCE,
  wakes,
  input: input => ({ kind: 'ordinary', input }) as Extract<RoutedInput, { kind: 'ordinary' }>,
})
const identitiesIn = (session: string) =>
  sourceRequestIdentities({ tenant, source: SOURCE, request: 'notice-1', session: id(session) })

/** `s-1` handed its work on to `s-2`; the scope is bound to `s-1`. */
function world(over: Partial<SystemWordDeps> = {}) {
  const sent: (readonly [string, string, string])[] = []
  const goesOn = { failure: { kind: 'continued', successor: id('s-2') } } as const
  const words = systemWords({
    owners: () =>
      ({
        lookup: async () => ({ kind: 'bound', tenant, session: 's-1', generation: '1' }),
      }) as never,
    running: async ({ session }) => (session === 's-1' ? { continuedBy: id('s-2') } : 'run-2'),
    accept: async ({ session, operation }) => {
      sent.push(['accept', session, operation])
      return session === 's-1' ? goesOn : { ok: {} }
    },
    interrupt: async ({ session, operation, run }) => {
      sent.push([run ?? 'no Run', session, operation])
      return session === 's-1' ? goesOn : { ok: { progress: {} } }
    },
    ...over,
  })
  return { words, sent }
}

describe('a word of the system to a session whose work another one continues', () => {
  it('that wakes begins at the session of the scope and is taken by the one that goes on', async () => {
    const { words, sent } = world()
    expect(await words.tell(tenant, word(true))).toBe('woken')
    expect(sent).toEqual([
      ['accept', 's-1', identitiesIn('s-1').accept],
      ['accept', 's-2', identitiesIn('s-2').accept],
    ])
  })

  it('that does not wake goes into the Run of the session that goes on, or finds it at rest', async () => {
    const { words, sent } = world()
    expect(await words.tell(tenant, word(false))).toBe('interrupted')
    const first = ['no Run', 's-1', identitiesIn('s-1').accept]
    expect(sent).toEqual([first, ['run-2', 's-2', identitiesIn('s-2').accept]])
    const resting = world({
      running: async ({ session }) => (session === 's-1' ? { continuedBy: id('s-2') } : null),
    })
    expect(await resting.words.tell(tenant, word(false))).toBe('idle')
    expect(resting.sent).toEqual([first])
  })

  it('that does not wake is one word when its answer was lost before the handoff and it is told again', async () => {
    const conflict = { failure: { kind: 'conflict', operation: 'known' as never } } as const
    for (const known of [{ ok: { progress: {} } }, conflict]) {
      const took: string[] = []
      const { words } = world({
        interrupt: async ({ session }) => {
          took.push(session)
          return known
        },
      })
      expect(await words.tell(tenant, word(false))).toBe('interrupted')
      expect(took).toEqual(['s-1'])
    }
  })

  it('goes on also when the session handed off since its Run was read', async () => {
    const { words, sent } = world({
      running: async () => 'run-1',
      interrupt: async ({ session }) => {
        sent.push(['interrupt', session, ''])
        return session === 's-1'
          ? { failure: { kind: 'continued', successor: id('s-2') } }
          : { ok: { progress: {} } }
      },
    })
    expect(await words.tell(tenant, word(false))).toBe('interrupted')
    expect(sent.map(([, session]) => session)).toEqual(['s-1', 's-2'])
  })

  it('was not told while the session that goes on is not there yet', async () => {
    const { words } = world({
      accept: async ({ session }) =>
        session === 's-1'
          ? { failure: { kind: 'continued', successor: id('s-2') } }
          : { failure: { kind: 'denied', action: 'accept' } },
    })
    expect(await words.tell(tenant, word(true))).toBe('not-told')
  })
})
