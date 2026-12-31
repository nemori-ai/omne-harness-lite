// @module-tag slow
// A no is for the whole conversation: the agent reads it, and neither way to call the tool brings the card again.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { hasBlock } from '../../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { partInput, sessionNamed, systemPart } from '../../support/system-part.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  sendInput,
} from '../authorization/release-flow-support.ts'
import { at } from '../session-provider/changeover-support.ts'
import { agentThat, letsItOpen, OPENS } from './journey.ts'

const AGAIN = { ...OPENS, id: 'call-open-again' }
const THROUGH_TOOLS = {
  id: 'call-open-through',
  tool: 'Tools',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'keep the book',
    params: {
      name: 'LongRun',
      command: 'open',
      arguments: { why: '要做好几天。', asks: ['首页快'] },
    },
  }),
}
/** An agent that has only Tools at hand: it reaches every other tool through that. */
async function publishThrough(tree: ReleaseTree) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'long-run-agent-')))
  const head = {
    name: 'through-tools',
    type: 'master',
    summary: 'Reaches its tools through Tools.',
    defaultModel: { name: 'anthropic/claude-sonnet-5.6' },
    inherit: { from: 'official', categories: ['tool'] },
    references: [{ category: 'tool', name: 'Tools', resident: true }],
  }
  writeFileSync(join(dir, 'AGENT.md'), `---\n${JSON.stringify(head)}\n---\nHelp.\n`)
  const made = await tree.cli(['asset', 'create', 'AgentDefinition:through-tools', '--dir', dir])
  expect(made.status, made.stderr + made.stdout).toBe(0)
}
const REFUSED = 'a prohibition does not allow it'
const ALL = { states: ['pending', 'decided', 'invalidated'] } as const

it.each([
  ['itself', 'general-purpose', OPENS, AGAIN],
  ['through Tools', 'through-tools', THROUGH_TOOLS, { ...THROUGH_TOOLS, id: 'call-again' }],
])(
  'where a conversation skips every question it still asks for the book, offers no refusal for this once alone, and after a no asks no more: called %s',
  { timeout: 120_000 },
  async (_how, definition, first, again) => {
    const { requests, script } = agentThat([[first], [], [again], []])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      if (definition === 'through-tools') await publishThrough(tree)
      const session = await tree.startSession('把首页弄快，要做好几天', definition)
      const card = await pendingCard(tree, session, 'the book')
      const offered = JSON.stringify(card.question)
      expect(offered).toContain('deny-session')
      expect(offered).not.toContain('deny-once')
      expect(offered).not.toContain('allow-always')
      await answerCard(tree, card, ['--option', 'deny-session'], 'reply-no')
      expect(toolResults(await endedRuns(tree, session, 1))).toHaveLength(1)

      await sendInput(tree, session, '接着做')
      const results = toolResults(await endedRuns(tree, session, 2))
      expect(results).toHaveLength(2)
      expect(results[1]).toContain(REFUSED)
      expect(await tree.cards({ sessionRef: session, ...ALL })).toHaveLength(1)
      expect(requests.some(asked => hasBlock(asked, 'long-run.asked'))).toBe(false)
    })
  },
)

it(
  'let through when it was called through Tools, it opens the book and takes the limit off the handoffs as well',
  { timeout: 120_000 },
  async () => {
    const { script } = agentThat([[THROUGH_TOOLS], []])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      await publishThrough(tree)
      const session = await tree.startSession('把首页弄快，要做好几天', 'through-tools')
      await letsItOpen(tree, session)
      const settings = await pollUntil(
        'the limit to be off',
        () => tree.clients.session['list-session-settings'](at(tree, session)),
        read => JSON.stringify(read).includes('"own":{"kind":"set"'),
      )
      expect(settings).toMatchObject({
        body: {
          settings: [{ effective: { value: { value: { value: true } }, source: 'session' } }],
        },
      })
    })
  },
)

it(
  'where nobody is there to ask, opening is refused with no card',
  { timeout: 120_000 },
  async () => {
    const { script } = agentThat([[OPENS], []])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const part = await systemPart(tree)
      const session = sessionNamed('unattended-book')
      const created = await part.create(session, { attendance: 'unattended', initial: null })
      if (!('ok' in created)) throw new Error(JSON.stringify(created))
      expect(await part.accept(session, partInput('book-start', 'start'))).toHaveProperty('ok')
      const history = await pollUntil(
        'the Run to end',
        () => historyOf(tree, session),
        seen => seen.some(entry => entry.kind === 'run.terminal'),
      )
      expect(toolResults(history).join('\n')).not.toContain('done LongRun open')
      expect(toolResults(history)).toHaveLength(1)
      expect(await tree.cards(ALL)).toEqual([])
    })
  },
)
