import { Context } from '@deepseek-ai/cordis'
import type { SessionId, WorkStanding } from '@omne-harness/session-contract'
import {
  SessionService,
  SessionWorkPrincipalsService,
  type SessionWorkPrincipalsService as Principals,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { standingIn } from '../../../src/rows/session-provider/work-port.ts'
import { fixtureTenant } from '../../entry/support.ts'

const AT = { tenant: fixtureTenant('a'), session: 'ses_1' as SessionId }
const WORK = { lifecycle: 'active', run: { kind: 'none' }, pending: [], frozen: null }

/** What a row that declares nothing of Session is told of some work. */
async function told(...provided: readonly ('principals' | 'session')[]): Promise<WorkStanding> {
  const root = new Context()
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
  // Every row is a plugin beside the others: what one provides is no ancestor's to the rest.
  const row = (name: string, apply: (ctx: Context) => void) => root.plugin({ name, apply })
  if (provided.includes('principals')) await row('principals', ctx => void new Issued(ctx))
  if (provided.includes('session')) await row('session', ctx => void new Sessions(ctx as never))
  const answer = new Promise<WorkStanding>((resolve, reject) => {
    row('asks', ctx => void standingIn(ctx)(AT).then(resolve, reject))
  })
  const standing = await answer
  if (provided.includes('principals')) expect(asked).toEqual(['coordinator'])
  return standing
}

describe('some work as a row that declares nothing of Session asks for it', () => {
  it('is told as it stands', async () => {
    expect(await told('principals', 'session')).toMatchObject({ kind: 'work', stands: 'quiet' })
  })

  it('cannot be told while Session, or who may read it, is away', async () => {
    expect(await told('principals')).toEqual({ kind: 'unavailable' })
    expect(await told('session')).toEqual({ kind: 'unavailable' })
  })
})
