import { PROVIDER_CASES, type PlatformWorld } from '@omne-harness/im-contract/testing'
import { describe, it } from 'vitest'
import { connected } from './account.ts'

type Text = Readonly<{ text: string }>
type Block = Readonly<{ type: string; text: Text; elements?: readonly Readonly<{ text: Text }>[] }>

async function world(): Promise<PlatformWorld> {
  const { slack, provider, access } = await connected()
  const id = slack.room('huadong')
  return {
    provider,
    access: access(),
    group: { id, name: 'huadong', kind: 'group' },
    speak: async text => void (await slack.say('xiaoli', id, `<@U_IM> ${text}`)),
    async repeats() {
      const last = slack.events.findLast(({ event }) => event.type === 'message')
      if (last !== undefined) await slack.again(last)
    },
    goesAway() {
      slack.faults.offline = true
      slack.drop()
      return () => void (slack.faults.offline = false)
    },
    meets(what) {
      slack.faults.refuse = what === 'refused' ? 'restricted_action' : null
      if (what === 'answer-lost') slack.faults.loseAnswers = 1
      if (what === 'too-soon') slack.faults.tooSoon = 1
    },
    async sent() {
      const all = await slack.messages(id)
      return all.filter(({ bot_id: bot }) => bot !== undefined).map(({ text }) => String(text))
    },
    links: slack.links,
    cards: {
      person: slack.user('xiaoli'),
      async shows(message) {
        const [channel = '', ts = ''] = message.split(':')
        const all = await slack.reads('xiaoli', channel)
        const blocks = (all.find(each => each.ts === ts)?.blocks ?? []) as Block[]
        return {
          text: blocks.flatMap(({ type, text }) => (type === 'section' ? text.text : [])).join(''),
          buttons: blocks.flatMap(({ elements = [] }) => elements.map(({ text }) => text.text)),
        }
      },
      async press(message, value) {
        const [channel = '', ts = ''] = message.split(':')
        await slack.press('xiaoli', channel, ts, value)
      },
    },
    close: slack.close,
  }
}

describe('Slack keeps what every platform keeps', () => {
  it.concurrent.each(PROVIDER_CASES)('$name', { timeout: 40_000 }, async ({ run }) => {
    const slack = await world()
    try {
      await run(slack)
    } finally {
      await slack.close()
    }
  })
})
