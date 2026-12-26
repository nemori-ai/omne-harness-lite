import { Context } from '@deepseek-ai/cordis'
import type { SessionId, WorkStanding } from '@omne-harness/session-contract'
import {
  SessionService,
  sessionWorkPrincipalsKey,
  SessionWorkPrincipalsService,
  type SessionWorkPrincipalsService as Principals,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { SessionWorkPortProvider } from '../../../src/rows/session-provider/work-port-provider.ts'
import { standingIn } from '../../../src/rows/session-provider/work-port.ts'
import { fixtureTenant } from '../../entry/support.ts'

const AT = { tenant: fixtureTenant('a'), session: 'ses_1' as SessionId }
const WORK = { lifecycle: 'active', run: { kind: 'none' }, pending: [], frozen: null }

/** What a domain is told of some work, in a scope where nobody issues principals, as every row that is not trusted with them runs. */
async function told(...there: readonly ('principals' | 'session' | 'port')[]) {
  const root = new Context()
  const trusted = root.isolate(sessionWorkPrincipalsKey)
  const asked: string[] = []
  class Issued extends SessionWorkPrincipalsService {
    readonly forSession = (async ({ actor }: { actor: string }) => {
      asked.push(actor)
      return { ok: { actor } }
    }) as unknown as Principals['forSession']
  }
  class Sessions extends SessionService<unknown> {
    readonly work = { readWork: async () => ({ ok: WORK }) } as never
    readonly management = {} as never
    readonly history = {} as never
    readonly reconciliation = {} as never
  }
  const row = (of: Context, name: string, apply: (ctx: Context) => void) =>
    of.plugin({ name, apply })
  if (there.includes('principals')) await row(trusted, 'issuer', ctx => void new Issued(ctx))
  if (there.includes('session')) await row(root, 'session', ctx => void new Sessions(ctx as never))
  if (there.includes('port'))
    await trusted.plugin({
      name: 'provider',
      inject: { [sessionWorkPrincipalsKey]: { required: false } },
      apply: ctx => void ctx.plugin(SessionWorkPortProvider),
    })
  const standing = await new Promise<WorkStanding>((resolve, reject) => {
    row(root, 'asks', ctx => {
      expect(ctx.get(sessionWorkPrincipalsKey, false)).toBeUndefined()
      standingIn(ctx)(AT).then(resolve, reject)
    })
  })
  return { standing, asked }
}

describe('some work as a domain that holds no principal of a session asks for it', () => {
  it('is told as it stands, read by the one who provides the port', async () => {
    const { standing, asked } = await told('principals', 'session', 'port')
    expect(standing).toMatchObject({ kind: 'work', stands: 'quiet' })
    expect(asked).toEqual(['coordinator'])
  })

  it('cannot be told while the port, Session or who may read it is away', async () => {
    for (const there of [
      ['principals', 'session'],
      ['principals', 'port'],
      ['session', 'port'],
    ] as const)
      expect((await told(...there)).standing).toEqual({ kind: 'unavailable' })
  })
})
