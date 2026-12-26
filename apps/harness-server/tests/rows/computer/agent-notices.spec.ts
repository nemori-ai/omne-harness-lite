import type { AgentWord } from '@omne-harness/computer'
import { tenantCodec } from '@omne-harness/legal-identity'
import { judgeMessage } from '@omne-harness/message'
import { describe, expect, it } from 'vitest'
import { tellAgent, wordInput } from '../../../src/rows/computer/agent-notices.ts'
import type { SystemWordDeps } from '../../../src/rows/session-input-sources/system-words.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('fixture tenant')
const SCOPE = JSON.stringify([encoded.value, 'scope-1'])

function world(run: string | null | undefined = 'run-1') {
  const sent: unknown[] = []
  const said = tellAgent({
    owners: () => ({
      lookup: async ({ ref }: { ref: string }) =>
        ref === 'scope-1' ? { kind: 'bound', tenant: TENANT, session: 's-1' } : { kind: 'unknown' },
    }),
    running: async () => run,
    accept: () => undefined,
    interrupt: async (input: unknown) => {
      sent.push(input)
      return { ok: { progress: {} } }
    },
  } as unknown as SystemWordDeps)
  const tell = (scope: string, name: string, what: AgentWord['what'] = 'everything') =>
    said(scope, { name, what, windows: what === 'everything' ? [] : ['w1'] })
  return { tell, sent }
}

describe('telling a session that the person stopped it', () => {
  it('goes into the Run at work, the same word for the same stop, and wakes nobody', async () => {
    const { tell, sent } = world()
    expect([await tell(SCOPE, 'l1'), await tell(SCOPE, 'l1'), await tell(SCOPE, 'l2')]).toEqual([
      'interrupted',
      'interrupted',
      'interrupted',
    ])
    expect(sent[0]).toMatchObject({ session: 's-1', run: 'run-1', urgent: { wake: false } })
    expect(sent[1]).toEqual(sent[0])
    expect(sent[2]).not.toEqual(sent[0])
  })

  it('has nothing to say to a session at rest, and is said again where nobody could be asked', async () => {
    const [resting, unread] = [world(null), world(undefined)]
    expect([await resting.tell(SCOPE, 'l1'), resting.sent]).toEqual(['heard', []])
    const asked = await tellAgent({
      ...({ owners: () => undefined } as unknown as SystemWordDeps),
    })(SCOPE, { name: 'l1', what: 'everything', windows: [] })
    expect(asked).toBe('not-told')
    expect(unread.sent).toEqual([])
  })

  it.each([
    ['everything', 'everything you do in the applications'],
    ['app', 'in one application, in every window of it, window w1 among them'],
    ['taken', 'took over window w1'],
    ['locked', 'in window w1 and locked it'],
    ['returned', 'gave window w1 back'],
  ] as const)('is a message of the system for %s', (what, words) => {
    const word = { name: 'l1', what, windows: ['w1'] }
    const judged = judgeMessage(wordInput(word, 'input-1' as never).message)
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
    expect(judged.ok.role).toBe('system_reminder')
    expect(JSON.stringify(judged.ok)).toContain(words)
  })

  it('wakes a session for a window that came back, and for nothing else', async () => {
    const woken: unknown[] = []
    const said = tellAgent({
      owners: () => ({ lookup: async () => ({ kind: 'bound', tenant: TENANT, session: 's-1' }) }),
      running: async () => null,
      accept: async (input: unknown) => (woken.push(input), { ok: {} }),
      interrupt: () => undefined,
    } as unknown as SystemWordDeps)
    for (const what of ['everything', 'app', 'taken', 'locked', 'returned'] as const)
      expect(await said(SCOPE, { name: what, what, windows: ['w1'] })).toBe('heard')
    expect(woken).toEqual([expect.objectContaining({ session: 's-1' })])
  })
})
