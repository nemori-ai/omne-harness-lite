import { Context } from '@deepseek-ai/cordis'
import type { SessionId, WorkStanding, WorkStop } from '@omne-harness/session-contract'
import {
  SessionService,
  sessionWorkPrincipalsKey,
  SessionWorkPrincipalsService,
  type SessionWorkPrincipalsService as Principals,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { SessionWorkPortProvider } from '../../../src/rows/session-provider/work-port-provider.ts'
import { workPortOf } from '../../../src/rows/session-provider/work-port.ts'
import { fixtureTenant } from '../../entry/support.ts'

const AT = { tenant: fixtureTenant('a'), session: 'ses_1' as SessionId }
const WORK = {
  lifecycle: 'active',
  run: { kind: 'active', run: 'run-1' },
  pending: [],
  frozen: null,
}

/** What a domain is told of some work, in a scope where nobody issues principals, as every row that is not trusted with them runs. */
async function told(...there: readonly ('principals' | 'session' | 'port')[]) {
  const root = new Context()
  const trusted = root.isolate(sessionWorkPrincipalsKey)
  const asked: string[] = []
  const cancelled: unknown[] = []
  class Issued extends SessionWorkPrincipalsService {
    readonly forSession = (async ({ actor }: { actor: string }) => {
      asked.push(actor)
      return { ok: { actor } }
    }) as unknown as Principals['forSession']
  }
  class Sessions extends SessionService<unknown> {
    readonly work = {
      readWork: async () => ({ ok: WORK }),
      cancelRun: async ({ principal, run }: { principal: unknown; run: string }) => (
        cancelled.push([principal, run]),
        { ok: {} }
      ),
    } as never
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
  const told = await new Promise<{ standing: WorkStanding; stopped: WorkStop }>(
    (resolve, reject) => {
      row(root, 'asks', ctx => {
        expect(ctx.get(sessionWorkPrincipalsKey, false)).toBeUndefined()
        const port = workPortOf(ctx, 'somebody')
        const both = async () => ({
          standing: await port.standing(AT),
          stopped: await port.stop({ ...AT, request: 'r-1', urgency: 'graceful' }),
        })
        both().then(resolve, reject)
      })
    },
  )
  return { ...told, asked, cancelled }
}

describe('some work as a domain that holds no principal of a session asks for it', () => {
  it('is told as it stands and stopped, each by the principal of the one who provides the port', async () => {
    const { standing, stopped, asked, cancelled } = await told('principals', 'session', 'port')
    expect(standing).toMatchObject({ kind: 'work', stands: 'running' })
    expect(stopped).toBe('asked')
    expect(new Set(asked)).toEqual(new Set(['coordinator', 'maintainer']))
    expect(cancelled).toEqual([[{ actor: 'maintainer' }, 'run-1']])
  })

  it('cannot be told or stopped while the port, Session or who may read it is away', async () => {
    const away = [
      ['principals', 'session'],
      ['principals', 'port'],
      ['session', 'port'],
    ] as const
    for (const there of away)
      expect(await told(...there)).toMatchObject({
        standing: { kind: 'unavailable' },
        stopped: 'later',
        cancelled: [],
      })
  })
})
