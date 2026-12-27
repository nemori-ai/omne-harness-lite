import { Context } from '@deepseek-ai/cordis'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import { workspaceCopiesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { SessionListChangesService } from '../../../src/rows/session-list-changes.ts'
import { workspaceCopyChangesOf } from '../../../src/rows/workspace-access/index.ts'
import { fixtureTenant } from '../../entry/support.ts'

const workspace = workspaceCodec.parse('wsp_00000000000000000000000000')
const textOf = (name: 'a' | 'b') => {
  const text = tenantCodec.encode(fixtureTenant(name))
  if (!text.ok) throw new Error(name)
  return text.value
}

it('tells of the copies of a workspace when a session of the tenant is listed as another one, and not for another tenant', async () => {
  const ctx = new Context()
  const news = new Set<() => void>()
  ctx.provide(workspaceCopiesKey, {
    news: {
      subscribe: (_workspace: unknown, told: () => void) => {
        news.add(told)
        return () => void news.delete(told)
      },
    },
  } as never)
  const sessions = new SessionListChangesService(ctx)
  await ctx.fiber.await()
  const [heard, closed] = [[] as string[], [] as string[]]
  const end = workspaceCopyChangesOf(ctx)(
    fixtureTenant('a'),
    (workspace.ok ? workspace.value : null) as never,
    { changed: () => void heard.push('changed'), closed: () => void closed.push('closed') },
  )
  sessions.tell(textOf('b'))
  expect(heard).toEqual([])
  sessions.tell(textOf('a'))
  expect(heard).toEqual(['changed'])
  news.forEach(tell => tell())
  expect(heard).toHaveLength(2)
  end?.()
  sessions.tell(textOf('a'))
  expect([heard.length, news.size]).toEqual([2, 0])
})
