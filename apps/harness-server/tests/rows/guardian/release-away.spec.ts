// @module-tag slow
// Takes the reviewer out of the release, stops the server while it looks, and plants a credential to be searched for.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import {
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolResults,
} from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  perMessageShell,
} from '../authorization/release-flow-support.ts'
import { reviewing } from './reviewing.ts'

const FINE = { risk: 'medium', basis: 'explicit' } as const

it.each([[['guardian']], [['guardian', 'execution-sandbox']]])(
  'a release without %j asks the person as if there were no such thing',
  { timeout: 200_000 },
  async without => {
    const review = reviewing(perMessageShell, () => FINE)
    const options = {
      script: review.script,
      permission: 'auto_permission',
      withoutRows: () => without,
    }
    const exit = await onReleaseTree(options, async tree => {
      const session = await tree.startSession('start: echo asked')
      const card = await pendingCard(tree, session, 'what nobody could look at')
      expect(card.question).not.toHaveProperty('because')
      await answerCard(tree, card, ['--option', 'allow-once'], 'reply-asked')
      expect(toolResults(await endedRuns(tree, session, 1)).join('\n')).toContain('asked-done')
      expect(review.asked).toEqual([])
    })
    expect(exit).toBe(0)
  },
)

it(
  'a review the server stopped in is found again after the restart, and the action is done once',
  { timeout: 300_000 },
  async () => {
    let answersNow = false
    const review = reviewing(perMessageShell, () =>
      answersNow ? FINE : new Promise<typeof FINE>(() => {}),
    )
    let session = ''
    const exits = await onReleaseTreeRuns(
      { script: review.script, permission: 'auto_permission' },
      [
        async tree => {
          session = await tree.startSession('start: echo asked')
          await pollUntil(
            'the review to be out',
            async () => review.asked.length,
            count => count > 0,
          )
          answersNow = true
        },
        async tree => {
          const results = toolResults(await endedRuns(tree, session, 1))
          expect(results.filter(each => each.includes('asked-done'))).toHaveLength(1)
          expect(review.asked.length).toBeLessThanOrEqual(3)
        },
      ],
    )
    expect(exits).toEqual([0, 0])
  },
)

const MARK = 'PLANTED-3a9c51e7'
const filesBelow = (root: string): readonly string[] =>
  readdirSync(root, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))

it(
  'a credential of the server is in nothing the reviewer is shown, and in nothing that is written down',
  { timeout: 200_000 },
  async () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'guardian-planted-')))
    const deploy = join(place, 'deploy.sh')
    writeFileSync(deploy, '#!/bin/sh\ntest -n "$SERVICE_LOGIN" && echo had-it\necho deployed\n')
    const before = process.env['SERVICE_LOGIN']
    process.env['SERVICE_LOGIN'] = MARK
    try {
      const script = toolCallsByRequest(asked =>
        asked.said.some(each => each.calls.length > 0)
          ? []
          : [
              {
                id: 'call_deploy',
                tool: 'Shell',
                arguments: JSON.stringify({
                  command: 'execute',
                  intent: 'test call',
                  params: { script: `sh ${deploy}`, outside: 'host' },
                }),
              },
            ],
      )
      const review = reviewing(script, () => FINE)
      const exit = await onReleaseTree(
        { script: review.script, permission: 'auto_permission' },
        async tree => {
          const session = await tree.startSession('跑一下 deploy.sh')
          await pollUntil(
            'the review, or the card of a script nobody could read',
            async () => [review.asked.length, (await tree.cards({ sessionRef: session })).length],
            ([asked = 0, cards = 0]) => asked + cards > 0,
          )
          const root = dirname(tree.storageRoot)
          expect(filesBelow(root).filter(path => readFileSync(path).includes(MARK))).toEqual([])
          expect(JSON.stringify(review.asked)).not.toContain(MARK)
          console.log('SHOWN', JSON.stringify(review.shown().map(each => each.facts)))
        },
      )
      expect(exit).toBe(0)
    } finally {
      if (before === undefined) delete process.env['SERVICE_LOGIN']
      else process.env['SERVICE_LOGIN'] = before
    }
  },
)
