import { describe, expect, it } from 'vitest'
import { sessionTitlesOf } from '../src/page/assembly.tsx'

type Asked = Readonly<{ tenant: unknown; cursor: string | null }>

const item = (session: string, title: string | null) => ({ session, title })

function lister(pages: Record<string, { sessions: unknown[]; next: string | null }>) {
  const asked: Asked[] = []
  const client = {
    'list-sessions': async (body: Asked) => {
      asked.push(body)
      return {
        outcome: 'succeeded',
        body: { ...pages[body.cursor ?? ''], completeness: 'complete' },
      }
    },
  }
  return { asked, client: client as unknown as Parameters<typeof sessionTitlesOf>[0] }
}

describe('the titles 待你决定 names its groups by', () => {
  it('reads page by page until every session asked for is found, keeping an untitled one as null', async () => {
    const { asked, client } = lister({
      '': { sessions: [item('ses_a', '整理资产页'), item('ses_x', '别的')], next: 'p2' },
      p2: { sessions: [item('ses_b', null)], next: 'p3' },
      p3: { sessions: [item('ses_c', '不会读到')], next: null },
    })
    const read = await sessionTitlesOf(client).read('tenant' as never, ['ses_a', 'ses_b'])
    expect([...read]).toEqual([
      ['ses_a', '整理资产页'],
      ['ses_b', null],
    ])
    expect(asked.map(body => body.cursor)).toEqual([null, 'p2'])
  })

  it('stops at a refusal and answers what it found, leaving the rest unknown', async () => {
    const client = {
      'list-sessions': async () => ({ outcome: 'denied' }),
    } as unknown as Parameters<typeof sessionTitlesOf>[0]
    expect((await sessionTitlesOf(client).read('tenant' as never, ['ses_a'])).size).toBe(0)
  })
})
