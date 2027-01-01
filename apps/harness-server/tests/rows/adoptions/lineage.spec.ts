import type { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { Relation, SessionId } from '@omne-harness/session-contract'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import {
  madeFromOf,
  noteMadeFrom,
  superiorsFrom,
  superiorsOf,
} from '../../../src/rows/agent-adoptions/lineage.ts'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('fixture tenant')
const tenant = parsed.value
const principalOf = (session: string) => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant,
  work: { owner: SESSION_WORK_OWNER, work: session },
})
const as = (session: string) => ({ principal: principalOf(session), tenant })
const childOf = (parent: string) =>
  ({ kind: 'child', parent: parent as SessionId, basis: {} }) as unknown as Relation

/** Sessions by name, each with where it came from and the agent it runs; every read of one is kept. */
function world(sessions: Readonly<Record<string, Readonly<{ from?: Relation; agent: string }>>>) {
  const reads: string[] = []
  const work = {
    async readWork({ session }: Readonly<{ session: string }>) {
      reads.push(session)
      const found = sessions[session]
      if (found === undefined) return { failure: { kind: 'not-found' } }
      const adopted = { owner: 'assets', name: found.agent, revision: 'v1', digest: 'd' }
      return { ok: { session, relation: found.from, definition: { adopted } } }
    },
  }
  const mappings = {
    adopted: async (_: unknown, { name }: Readonly<{ name: string }>) =>
      name === 'removed'
        ? { kind: 'absent', reason: 'gone' }
        : { kind: 'found', side: { definition: { name }, references: [] } },
  }
  const ctx = {
    intercept: () => ({ get: () => ({ work }) }),
    get: () => mappings,
  } as unknown as Context & { root: unknown }
  Object.assign(ctx, { root: ctx })
  Object.assign(toolRuntimeHolder(ctx), {
    workPrincipals: () => ({
      forSession: async ({ session }: Readonly<{ session: string }>) => ({
        ok: principalOf(session),
      }),
    }),
  })
  return { ctx, reads }
}
const namesOf = (found: Awaited<ReturnType<typeof superiorsOf>>) =>
  found?.map(({ definition }) => definition.name)

describe('where a session came from', () => {
  let w: ReturnType<typeof world>
  beforeEach(() => {
    w = world({
      top: { agent: 'chief' },
      middle: { agent: 'plain', from: childOf('top') },
      low: { agent: 'packer', from: childOf('middle') },
      orphan: { agent: 'packer', from: childOf('gone') },
      stray: { agent: 'packer', from: childOf('old') },
      old: { agent: 'removed' },
    })
  })

  it('costs a session a person started no read once its run was adopted, and one read where the server came back in between', async () => {
    noteMadeFrom(w.ctx, 'top' as SessionId, undefined)
    for (let pass = 0; pass < 3; pass += 1) expect(await superiorsOf(w.ctx, as('top'))).toEqual([])
    expect(w.reads).toEqual([])
    const back = world({ top: { agent: 'chief' } })
    for (let pass = 0; pass < 3; pass += 1)
      expect(await superiorsOf(back.ctx, as('top'))).toEqual([])
    expect(back.reads).toEqual(['top'])
  })

  it('gives every one above, from the nearest to the one a person started, each read once', async () => {
    noteMadeFrom(w.ctx, 'low' as SessionId, childOf('middle'))
    expect(namesOf(await superiorsOf(w.ctx, as('low')))).toEqual(['plain', 'chief'])
    expect(w.reads).toEqual(['middle', 'top'])
  })

  it('is unread, never fewer, where one above cannot be read or its agent is gone', async () => {
    expect(await superiorsOf(w.ctx, as('orphan'))).toBeUndefined()
    expect(await superiorsOf(w.ctx, as('stray'))).toBeUndefined()
    expect(await madeFromOf(w.ctx, as('unknown'))).toBeUndefined()
  })

  it('is none for who works for no session, and ends where a line does not', async () => {
    expect(await superiorsOf(w.ctx, { principal: undefined, tenant })).toEqual([])
    const round = world({
      a: { agent: 'x', from: childOf('b') },
      b: { agent: 'y', from: childOf('a') },
    })
    expect(await superiorsFrom(round.ctx, tenant, 'a' as SessionId)).toBeUndefined()
    expect(round.reads.length).toBeLessThanOrEqual(16)
  })
})
