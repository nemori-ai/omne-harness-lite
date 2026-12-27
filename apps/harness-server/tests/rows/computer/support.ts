import { appFacts, seen } from '@omne-harness/computer/testing'
import { playedHelper } from '../../support/played-helper.ts'
import { toolCallsByRequest, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import { lastSpelledAt, recoveryOf, toolsCall } from '../../support/tools-flow.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { noisePng } from '../media-access/support.ts'

export const [A, B]: readonly [string, string] = ['https://a.example', 'https://b.example']
/** What an assembly with a browser of its own keeps the agent from, and what it says of it. */
export const WEB = {
  what: { opens: 'web-addresses' },
  words: 'Web pages are read another way here.',
} as const

/** Each message names the calls of one round, as `DO [{"command":…,"params":…},…]`; they are made in one batch. */
type Asked = Parameters<Parameters<typeof toolCallsByRequest>[0]>[0]
const callsOf = ({ said }: Pick<Asked, 'said'>) => {
  const at = lastSpelledAt(said, /DO \[/u)
  if (said.slice(at + 1).some(each => each.from === 'tool')) return []
  const asked = /DO (\[.*\])/su.exec(said[at]?.text ?? '')
  if (asked === null) return []
  return (JSON.parse(asked[1]!) as { tool?: string }[]).map(
    ({ tool = 'Computer', ...call }, index) => ({
      id: `call_${at}_${index}`,
      tool,
      arguments: JSON.stringify(call),
    }),
  )
}
export const doing = toolCallsByRequest(callsOf)
/** The same, also where the message is from another agent, and reading on what `Tools` answers is not over yet. */
export const doingAsTold = toolCallsByRequest(asked => {
  // A reminder may stand after the answers of the last calls.
  const answers = asked.said.slice(asked.said.findLastIndex(each => each.from === 'assistant') + 1)
  const next = answers.map(recoveryOf).find(each => each !== undefined)
  if (next !== undefined) return [toolsCall(`read_${asked.said.length}`, next.command, next.params)]
  const said = asked.said.map(each =>
    /(?:Another agent dispatched one piece of work to you|^From session: )/mu.test(each.text)
      ? { ...each, from: 'person' as const }
      : each,
  )
  return callsOf({ said })
})
/** The same, writing down what each request says to the model. */
export const doingAndHearing = (heard: string[]) =>
  toolCallsByRequest(asked => {
    heard.push(asked.said.map(({ text }) => text).join('\n'))
    return callsOf(asked)
  })

export const desktop = () => {
  const helper = playedHelper({ png: noisePng(64, 48), width: 64, height: 48 })
  const web = { opensWebAddresses: true }
  const surf = (site: string) => ({
    facts: appFacts('Surf', web),
    run: 'surf#1',
    site,
    elements: [seen('p', 'heading', `Page of ${site}`)],
  })
  const apps = (site = A) => [
    {
      facts: appFacts('Notes'),
      run: 'notes#1',
      elements: [
        seen('a', 'text field', 'City', 'Lisbon'),
        seen('b', 'password field', 'Password', '[password]'),
        seen('c', 'button', 'Save'),
      ],
      clicked: {
        c: [seen('a', 'text field', 'City', 'Porto'), seen('d', 'static text', '', 'Saved')],
      },
    },
    { facts: appFacts('Paint'), run: 'paint#1' },
    surf(site),
  ]
  helper.show(apps())
  return {
    ...helper,
    goTo: (site: string) => helper.show(apps(site)),
    /** The person takes the stop off in the menu bar. */
    lift: () => helper.show(apps(), { lifts: true }),
  }
}
const say = (...calls: readonly object[]) => `DO ${JSON.stringify(calls)}`
export const open = (app: string, more = {}) => ({ command: 'open', params: { app, ...more } })
export async function round(
  tree: ReleaseTree,
  calls: readonly object[],
  reply?: string,
  during?: () => void,
) {
  const session = await tree.startSession(say(...calls))
  const card = reply === undefined ? null : await pendingCard(tree, session, 'the card of the call')
  if (card !== null) {
    during?.()
    await answerCard(tree, card, ['--option', reply!], `reply-${session}`)
  }
  return { session, card, results: toolResults(await endedRuns(tree, session, 1)) }
}

/** Another round in the same session, where its windows are still held; every result of the session so far. */
export async function again(
  tree: ReleaseTree,
  session: string,
  calls: readonly object[],
  { rounds = 2, reply }: Readonly<{ rounds?: number; reply?: (card: unknown) => string }> = {},
) {
  const sent = await tree.cli(['send-input', '--session', session, '--text', say(...calls)])
  if (sent.status !== 0) throw new Error(sent.stderr)
  if (reply !== undefined) {
    const card = await pendingCard(tree, session, 'the card of the call')
    await answerCard(tree, card, ['--option', reply(card.question)], `reply-${session}-${rounds}`)
  }
  return toolResults(await endedRuns(tree, session, rounds))
}
