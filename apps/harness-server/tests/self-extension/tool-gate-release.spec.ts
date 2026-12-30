// @module-tag slow
// Starts the release tree: the gate of a tool a tenant published asks a person, as the gate of any tool does.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { answerCard, pendingCard } from '../rows/authorization/release-flow-support.ts'
import { extensions, follow, tools } from '../support/planned-model.ts'
import { toolUsage } from '../support/release-tree.ts'
import { COUNT_PY, inWorkspace, WORDCOUNT, workspaceExit } from './support.ts'

const count = (text: string) =>
  tools('execute', { name: 'wordcount', command: null, arguments: { text } })
const publishAs = (id: string) =>
  extensions('publish', {
    id,
    category: 'tool',
    name: 'wordcount',
    dir: 'work/wordcount',
    brings: 'data',
  })
const publish = publishAs('op-1')

describe('the gate of a tool a tenant published, where gates ask, on the release tree', () => {
  it(
    'shows a release card that names the tool; a refusal starts nothing, and a release for the one call runs it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(
        async (ask, tree, project, session) => {
          mkdirSync(join(project, 'work/wordcount'), { recursive: true })
          writeFileSync(join(project, 'work/wordcount/tool.json'), JSON.stringify(WORDCOUNT))
          writeFileSync(join(project, 'work/wordcount/count.py'), COUNT_PY)
          expect(await ask([publish])).toContain('done OmneExtensions publish')
          const ran = () => toolUsage(tree.storageRoot).filter(row => row.tool === 'wordcount')

          const refused = ask([count('one two')])
          const first = await pendingCard(tree, session, 'the refused call')
          expect(first.question).toMatchObject({
            kind: 'release',
            target: { tool: 'wordcount', command: null },
            gateTitle: '调用',
          })
          await answerCard(tree, first, ['--option', 'deny-once'], 'reply-deny')
          const said = await refused
          expect(said).not.toMatch(/^2$/mu)
          expect(ran()).toEqual([])

          const released = ask([count('one two three')], [follow], [follow])
          const second = await pendingCard(tree, session, 'the released call')
          await answerCard(tree, second, ['--option', 'allow-once'], 'reply-allow')
          expect(await released).toMatch(/^3$/mu)
          expect(ran()).toHaveLength(1)

          // A release for one call is spent by it: the next call asks again.
          const again = ask([count('one')])
          const third = await pendingCard(tree, session, 'the call after the released one')
          await answerCard(tree, third, ['--option', 'deny-once'], 'reply-deny-again')
          await again
          expect(ran()).toHaveLength(1)
        },
        { permission: 'auto_permission' },
      )
    },
  )

  it(
    'says which options cannot be chosen, and why an answer is refused: a tool a tenant published has no setting an always answer could write',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(
        async (ask, tree, project, session) => {
          mkdirSync(join(project, 'work/wordcount'), { recursive: true })
          writeFileSync(join(project, 'work/wordcount/tool.json'), JSON.stringify(WORDCOUNT))
          writeFileSync(join(project, 'work/wordcount/count.py'), COUNT_PY)
          expect(await ask([publish])).toContain('done OmneExtensions publish')

          const denied = ask([count('one two')])
          const card = await pendingCard(tree, session, 'the denied call')
          const at = ['--request', card.ref.request.requestId, '--card', card.ref.cardId]
          const read = await tree.cli(['read-card', ...at])
          expect(read.stderr).toMatch(/^ {2}deny-once 本次不放行：.*(?<!（现在不能选）)$/mu)
          expect(read.stderr).toMatch(/^ {2}deny-always 始终禁止：.*（现在不能选）$/mu)
          for (const option of ['始终禁止', 'deny-always']) {
            const revision = ['--revision', card.revision]
            const said = await tree.cli(['submit-reply', ...at, ...revision, '--option', option])
            expect(said.status).toBe(3)
            expect(JSON.parse(said.stdout)).toMatchObject({
              outcome: 'invalid',
              body: { reason: 'unknown-option' },
            })
            expect(said.stderr).toContain('no such option, or it cannot be chosen now')
          }
          const still = await pendingCard(tree, session, 'the card that was not answered')
          expect(still).toEqual(card)
          await answerCard(tree, still, ['--option', 'deny-once'], 'reply-by-id')
          expect(await denied).not.toMatch(/^2$/mu)
          expect(toolUsage(tree.storageRoot).filter(row => row.tool === 'wordcount')).toEqual([])
        },
        { permission: 'auto_permission' },
      )
    },
  )

  it(
    'keeps a release for the session to the version a person released: a new version of that name asks again',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(
        async (ask, tree, project, session) => {
          mkdirSync(join(project, 'work/wordcount'), { recursive: true })
          writeFileSync(join(project, 'work/wordcount/tool.json'), JSON.stringify(WORDCOUNT))
          writeFileSync(join(project, 'work/wordcount/count.py'), COUNT_PY)
          expect(await ask([publish])).toContain('done OmneExtensions publish')
          const ran = () => toolUsage(tree.storageRoot).filter(row => row.tool === 'wordcount')

          const released = ask([count('one two three')], [follow], [follow])
          const card = await pendingCard(tree, session, 'the first call')
          await answerCard(tree, card, ['--option', 'allow-session'], 'reply-session')
          expect(await released).toMatch(/^3$/mu)
          expect(await ask([count('one two')], [follow], [follow])).toMatch(/^2$/mu)
          expect(ran()).toHaveLength(2)

          writeFileSync(join(project, 'work/wordcount/count.py'), 'print("another script")\n')
          expect(await ask([publishAs('op-2')])).toContain('done OmneExtensions publish')
          const replaced = ask([count('one')])
          const asked = await pendingCard(tree, session, 'the call of the new version')
          await answerCard(tree, asked, ['--option', 'deny-once'], 'reply-deny-new')
          expect(await replaced).not.toContain('another script')
          expect(ran()).toHaveLength(2)
        },
        { permission: 'auto_permission' },
      )
    },
  )

  it(
    'does not run a tool that was published in the very step that calls it without the release the call needs',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      // A refusal after the attempt budget leaves the forward unconfirmed, and the server then stops as incomplete (#1413): not the subject here.
      const exit = await workspaceExit(
        async (ask, tree, project, session) => {
          mkdirSync(join(project, 'work/wordcount'), { recursive: true })
          writeFileSync(join(project, 'work/wordcount/tool.json'), JSON.stringify(WORDCOUNT))
          writeFileSync(join(project, 'work/wordcount/count.py'), COUNT_PY)
          const ran = () => toolUsage(tree.storageRoot).filter(row => row.tool === 'wordcount')

          // When the step is admitted the name stands for nothing; when the call runs the tool is there.
          const both = ask([publish, count('one two three')], [follow], [follow])
          await new Promise(resolve => setTimeout(resolve, 15_000))
          const cards = await tree.cards({ sessionRef: session, states: ['pending'] })
          for (const item of cards)
            await answerCard(tree, item.card, ['--option', 'deny-once'], 'reply-deny-same-step')
          const said = await both
          expect(said).toContain('done OmneExtensions publish')
          expect(said).not.toMatch(/^3$/mu)
          expect(ran()).toEqual([])
        },
        { permission: 'auto_permission' },
      )
      expect([0, 5]).toContain(exit)
    },
  )
})
