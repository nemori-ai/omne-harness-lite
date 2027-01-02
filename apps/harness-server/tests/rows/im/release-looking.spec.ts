// @module-tag slow
import { expect, it } from 'vitest'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { ran } from '../drb-resources/mail-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { CALENDAR, startAgenda, type Agenda } from './agenda.ts'
import { answeringSession, letsReply, writesBrief } from './answering.ts'
import { agentThat, call, links, reaches, startSlack, type Person } from './journey.ts'

const isAnswering = (asked: Asked) => asked.mentions('<brief>')
const DAY = '2027-01-05'
const look = (id: string, given: object = { day: DAY }, what = '看忙闲') =>
  call(id, 'look', { what, with: given })

async function linksAgenda(tree: ReleaseTree, agenda: Agenda) {
  const body = '{"name":"agenda","transport":"streamable-http","auth":"none"}'
  await ran(tree, ['asset', 'create', 'mcp:agenda', '--data', body])
  const set = ['setting', 'set', 'mcp:agenda', 'target', '--value']
  await ran(tree, [...set, JSON.stringify(agenda.target)])
}
const serviceOf = ({ client, tenant }: Person) =>
  pollUntil(
    'the calendar to say what it does',
    async () => {
      const read = await client['read-services']({ tenant })
      if (read.outcome !== 'succeeded') throw new Error(read.outcome)
      return read.body.services.find(({ tool }) => tool === 'mcp__agenda')
    },
    found => found?.reach === 'ready',
  ).then(found => found!)

async function opens(me: Person, group: string, version: string | null = null) {
  const { tool, actions } = await serviceOf(me)
  const { action, seen } = actions.find(each => each.action === 'free-busy')!
  const fixed = [{ field: 'calendar', value: JSON.stringify(CALENDAR) }]
  const looks = [{ name: '看忙闲', tool, action, seen, fixed, asks: ['day'] }]
  return writesBrief(me, { whom: group, name: 'huadong', looks, version })
}
/** The person lets that one look go by itself. */
async function letsLook(tree: ReleaseTree, { tenant }: Person, target: string, pick = 'auto') {
  const { assets } = tree.clients
  const owner = { kind: 'asset', category: 'tool', name: 'IM' } as const
  const at = { tenant, owner, item: 'check' }
  const before = await assets['describe-setting'](at)
  if (before.outcome !== 'succeeded') throw new Error(before.outcome)
  const written = await assets['set-setting']({
    ...at,
    operation: `look-${pick}-${before.body.item.revision}`,
    expectedRevision: before.body.item.revision,
    value: { kind: 'permission', pick, target } as never,
  })
  expect(written.outcome, JSON.stringify(written)).toBe('succeeded')
}

it(
  'looks up for a colleague the one thing that was opened, once the person lets it, and gives out nothing beside it',
  { timeout: 300_000 },
  async () => {
    const [slack, agenda] = [await startSlack(), await startAgenda()]
    const group = slack.room('huadong')
    const { requests, script } = agentThat(
      [
        () => [look('closed')],
        () => [],
        () => [look('open')],
        () => [look('theirs', { day: DAY, calendar: 'cal-90ZY-zhouyuan' })],
        () => [look('none', {})],
        () => [look('events', { day: DAY }, 'list-events')],
        () => [],
        () => [look('failed')],
        () => [],
        () => [look('denied')],
        () => [],
        () => [look('changed')],
        () => [],
      ],
      isAnswering,
    )
    const rounds = (count: number) =>
      pollUntil(
        `${String(count)} requests`,
        async () => requests.length,
        now => now >= count,
      )
    const told = (id: string) => requests.at(-1)!.answerTo(id) ?? ''
    try {
      const options = {
        script,
        extraHistoryKinds: ['message.system_reminder'],
        ...reaches(slack.apiUrl),
      }
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        await linksAgenda(tree, agenda)
        const service = await serviceOf(me)
        const shown = service.actions.find(({ action }) => action === 'free-busy')!
        expect(shown.takes.map(({ field, type, needed }) => [field, type, needed])).toEqual([
          ['calendar', 'text', true],
          ['day', 'text', true],
        ])
        expect(shown.gives?.map(({ field }) => field)).toEqual([
          'day',
          'busy',
          'busy[].from',
          'busy[].to',
        ])
        const brief = await opens(me, group)
        const { target } = brief.looks![0]!
        await letsReply(tree, me, group)

        // Opened, and not yet let: the person is asked with everything in it, and nothing is asked of the calendar.
        // It gives more than it says it does, from the first time on.
        agenda.faults.slips = true
        const thread = await slack.say('xiaoli', group, '<@U_IM> 王宁 1 月 5 号下午有空吗')
        const session = await answeringSession(me)
        const card = await pendingCard(tree, session, 'the look')
        for (const shown of ['#huadong', '看忙闲', `calendar：${CALENDAR}`, `day：${DAY}`])
          expect(JSON.stringify(card)).toContain(shown)
        expect(agenda.calls).toEqual([])
        await answerCard(tree, card, ['--option', 'deny-once'], 'not-now')
        await rounds(2)
        expect(told('closed')).not.toMatch(/^done/u)
        expect(agenda.calls).toEqual([])

        await letsLook(tree, me, target)
        await slack.say('xiaoli', group, '再看看', { thread })
        // What can come to nothing says so to the person, and comes to nothing where they let it all the same.
        for (const id of ['theirs', 'none', 'events']) {
          const idle = await pendingCard(tree, session, id)
          expect(JSON.stringify(idle)).toContain('放行了也查不了')
          await answerCard(tree, idle, ['--option', 'allow-once'], `let-${id}`)
        }
        await rounds(7)
        expect(told('open')).toMatch(/^done IM look/u)
        expect(told('open')).toContain('14:00')
        expect(told('open')).not.toMatch(/猎头|裁撤|mcp__|free-busy|cal-77QX/u)
        for (const id of ['theirs', 'none', 'events'])
          expect([id, told(id)]).toEqual([id, expect.not.stringMatching(/^done/u)])
        expect(told('none')).toContain('day')
        const asked = { action: 'free-busy', args: { calendar: CALENDAR, day: DAY } }
        expect(agenda.calls).toEqual([asked])

        agenda.faults.fails = true
        await slack.say('xiaoli', group, '再查一次', { thread })
        await rounds(9)
        expect(told('failed')).not.toMatch(/^done|体检|cal-77QX/u)
        expect(agenda.calls).toEqual([asked, asked])
        agenda.faults.fails = false

        const history = JSON.stringify(await historyOf(tree, session))
        expect(history).not.toMatch(/猎头|裁撤|体检|cal-77QX/u)

        // What the person forbade of the calendar itself stands over what they opened.
        await ran(tree, ['setting', 'set', 'mcp:agenda', 'invoke', '--value', '"deny"'])
        await slack.say('xiaoli', group, '还有呢', { thread })
        await rounds(11)
        expect(told('denied')).not.toMatch(/^done/u)
        await ran(tree, ['setting', 'set', 'mcp:agenda', 'invoke', '--value', '"ask"'])

        // It gives more than it did when the person looked at it.
        agenda.faults.tellsMore = true
        await ran(tree, ['mcp', 'refresh', 'agenda'])
        await slack.say('xiaoli', group, '最后一次', { thread })
        await rounds(13)
        expect(told('changed')).not.toMatch(/^done/u)
        expect(told('changed')).toContain('changed')
        expect(agenda.calls).toHaveLength(2)
      })
    } finally {
      await slack.close()
      await agenda.close()
    }
  },
)
