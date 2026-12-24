import { tenantCodec } from '@omne-harness/legal-identity'
import { judgeMessage } from '@omne-harness/message'
import { describe, expect, it } from 'vitest'
import { stoppedInput, tellStopped } from '../../../src/rows/computer/agent-notices.ts'
import type { SystemWordDeps } from '../../../src/rows/session-input-sources/system-words.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('fixture tenant')
const SCOPE = JSON.stringify([encoded.value, 'scope-1'])

function world(run: string | null | undefined = 'run-1') {
  const sent: unknown[] = []
  const tell = tellStopped({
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
  return { tell, sent }
}

describe('telling a session that the person stopped it', () => {
  it('goes into the Run at work, the same word for the same stop, and wakes nobody', async () => {
    const { tell, sent } = world()
    expect([await tell(SCOPE, 'l1'), await tell(SCOPE, 'l1'), await tell(SCOPE, 'l2')]).toEqual([
      true,
      true,
      true,
    ])
    expect(sent[0]).toMatchObject({ session: 's-1', run: 'run-1', urgent: { wake: false } })
    expect(sent[1]).toEqual(sent[0])
    expect(sent[2]).not.toEqual(sent[0])
  })

  it('has nothing to say to a session at rest, and is said again where nobody could be asked', async () => {
    const [resting, unread] = [world(null), world(undefined)]
    expect([await resting.tell(SCOPE, 'l1'), resting.sent]).toEqual([true, []])
    const asked = await tellStopped({
      ...({ owners: () => undefined } as unknown as SystemWordDeps),
    })(SCOPE, 'l1')
    expect(asked).toBe(false)
    expect(unread.sent).toEqual([])
  })

  it('is a message of the system that names no application and no window', () => {
    const judged = judgeMessage(stoppedInput('l1', 'input-1' as never).message)
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
    expect(judged.ok.role).toBe('system_reminder')
    expect(JSON.stringify(judged.ok)).toContain('only they can')
  })
})
