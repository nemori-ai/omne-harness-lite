// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'
import { encodeTenantText } from '@omne-harness/public-contract'
import type { SessionTitles } from '../src/cordis.ts'
import { PostRow } from '../src/view/post-row.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const report = (more: Partial<NotificationSummaryBody> = {}): NotificationSummaryBody =>
  ({
    source: 'agent.posts',
    event: 'abc.daily-12-02',
    recipient: { kind: 'person' },
    sequence: 3,
    type: 'routine',
    title: '仓库 issue 日报',
    level: 'weak',
    cause: { kind: 'named' },
    acceptedAt: '2026-12-02T01:00:00.000Z',
    marks: { seenAt: null, resolved: null, supersededBy: null, snoozedUntil: null },
    external: false,
    subject: 'ses_1',
    place: 'ses_top',
    replaceKey: 'abc.daily',
    ...more,
  }) as NotificationSummaryBody

function drawn(entry: NotificationSummaryBody, titles: SessionTitles | undefined) {
  const opened: string[] = []
  const asked: string[][] = []
  const lent =
    titles === undefined
      ? undefined
      : {
          read: (tenant: Parameters<SessionTitles['read']>[0], sessions: readonly string[]) => {
            asked.push([encodeTenantText(tenant), ...sessions])
            return titles.read(tenant, sessions)
          },
        }
  render(
    <PostRow
      entry={entry}
      tenant={TENANT}
      generic={() => <span>the generic row</span>}
      titles={{ get: () => lent, subscribe: () => () => undefined }}
      open={session => opened.push(session)}
    />,
  )
  return { opened, asked }
}

const named = (title: string | null): SessionTitles => ({
  read: async (_tenant, sessions) => new Map(sessions.map(session => [session, title])),
})
const failing: SessionTitles = { read: async () => Promise.reject(new Error('offline')) }
const line = () => document.querySelector('.notification-post')?.textContent

describe('a report an agent posted, as the inbox draws it', () => {
  it('written in another session than its block is of: under the row, names that session, says a newer one replaces it, and opens that session', async () => {
    const { opened, asked } = drawn(report(), named('盯 issue 的会话'))
    await settle()
    expect(document.body.textContent?.startsWith('the generic row')).toBe(true)
    expect(asked).toEqual([[TENANT, 'ses_1']])
    expect(line()).toBe('「盯 issue 的会话」里的 agent 写的 · 新的一份会顶替这一份')
    fireEvent.click(screen.getByRole('button', { name: '「盯 issue 的会话」' }))
    expect(opened).toEqual(['ses_1'])
  })

  it.each([
    ['no title is lent', undefined],
    ['the session has no title', named(null)],
    ['the titles cannot be read', failing],
  ] as const)('says a session when %s, and still opens it', async (_case, titles) => {
    const { opened } = drawn(report({ replaceKey: null }), titles)
    await settle()
    expect(line()).toBe('一个会话里的 agent 写的')
    fireEvent.click(screen.getByRole('button', { name: '一个会话' }))
    expect(opened).toEqual(['ses_1'])
  })

  it.each([[{ place: 'ses_1' }], [{ place: null }]])(
    'written in the conversation of its own block (%o): names no session and asks for no title',
    async at => {
      const { asked } = drawn(report(at), named('盯 issue 的会话'))
      await settle()
      expect(line()).toBe('新的一份会顶替这一份')
      expect(asked).toEqual([])
      cleanup()
      drawn(report({ ...at, replaceKey: null }), named('盯 issue 的会话'))
      expect(line()).toBeUndefined()
    },
  )

  it('once a newer one replaced it, says nothing more about being replaced', async () => {
    const supersededBy = { source: 'agent.posts', event: 'abc.daily-12-03' }
    const marks = { ...report().marks, supersededBy }
    drawn(report({ marks }), named('盯 issue 的会话'))
    await settle()
    expect(line()).toBe('「盯 issue 的会话」里的 agent 写的')
  })
})
