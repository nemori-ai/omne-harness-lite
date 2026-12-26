// @module-tag slow
import { computerProtocol } from '@omne-harness/computer-protocol'
import { revisionOf } from '@omne-harness/public-contract'
import { spawnSync } from 'node:child_process'
import { dirname } from 'node:path'
import { expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { observed } from '../../support/observed.ts'
import { blockIn } from '../../support/reminder-blocks.ts'
import { PLAYED_PICTURE } from '../../support/played-helper.ts'
import {
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { again, desktop, doing, open, round } from './support.ts'

const revision = revisionOf(computerProtocol)
const watch = observed('computer/v1', revision)
type Answer = Readonly<{ outcome: string; body: any }>
let asked = 0
async function ask(
  { port, home }: ReleaseTree,
  operation: string,
  body: Readonly<Record<string, unknown>>,
): Promise<Answer> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/api/computer/v1/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': `m-${operation}-${String((asked += 1))}`,
      'omne-contract-revision': String(revision),
    },
    body: JSON.stringify({ tenant: savedTenant(home), ...body }),
  })
  return (await response.json()) as Answer
}
const DONE = { outcome: 'succeeded', body: {} }
const skip = process.platform !== 'darwin'

it(
  'a person sees the window live, takes it over, locks it, and gives it back; the agent that asks for help goes on with their answer',
  { skip, tags: ['slow'], timeout: 480_000 },
  async () => {
    const played = desktop()
    const requests: Asked[] = []
    const script: GatewayScript = request => {
      requests.push(request.asked)
      return doing(request)
    }
    /** What the model was last told it has of the desktop. */
    const standing = () => blockIn(requests.at(-1), 'computer.windows')
    const options = {
      script,
      permission: 'bypass-permissions',
      hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const { session, results } = await round(tree, [open('Notes')])
      const ref = /window=(w\S+)/u.exec(results[0]!)![1]!
      expect(() => blockIn(requests[0], 'computer.windows')).toThrow('carries no computer.windows')
      const notes = { window: ref, app: 'Notes' }
      expect(standing()).toEqual({ value: { windows: [{ ...notes, with: 'you' }] } })
      const listed = async () => {
        const answer = await ask(tree, 'list-windows', { session })
        expect(answer).toMatchObject({ outcome: 'succeeded', body: { unplaced: 0 } })
        return answer.body.windows as readonly Record<string, any>[]
      }
      const [seen] = await listed()
      expect(await listed()).toEqual([
        {
          window: expect.any(String),
          app: { run: 'notes#1', name: 'Notes', locked: false },
          title: 'Notes',
          session,
          busy: expect.any(Boolean),
          hold: { holder: 'agent', locked: false },
        },
      ])
      const window = seen!['window'] as string

      const ages: number[] = []
      const { frames } = await watch(tree, 'observe-window', { window, pixels: 800 }, all => {
        const last = all.at(-1)
        if (last?.kind === 'picture') {
          const text = Buffer.from(last['bytes'] as string, 'base64').toString('utf8')
          const at = new RegExp(`${PLAYED_PICTURE} \\d+ (\\d+);`, 'u').exec(text)
          ages.push(Date.now() - Number(at![1]))
        }
        return ages.length >= 200
      })
      expect(frames.slice(0, 2).map(({ kind }) => kind)).toEqual(['held', 'face'])
      const pictures = frames.filter(({ kind }) => kind === 'picture')
      expect(pictures[0]).toMatchObject({ number: 1, codec: 'avc1.42e01f' })
      const late = ages.toSorted((a, b) => a - b)[Math.floor(ages.length * 0.95)]!
      process.stdout.write(`a picture is ${String(late)} ms old at most, for 95 of 100\n`)
      expect(late).toBeLessThan(100)
      await pollUntil(
        'nobody watches any more',
        () => played.asked(),
        all => all.some(line => line.startsWith('unwatch')),
      )

      expect(await ask(tree, 'take-window', { window })).toEqual(DONE)
      const [, barred] = await again(tree, session, [
        { command: 'read', params: { app: 'Notes', window: ref } },
      ])
      expect(barred).toContain('the person has this window now')
      const typed = { by: 'a page', number: 1, inputs: [{ act: 'text', text: 'theirs' }] }
      expect(await ask(tree, 'use-window', { window, ...typed })).toEqual(DONE)
      expect(played.asked().some(line => line.startsWith('use'))).toBe(true)
      expect(standing()).toEqual({ value: { windows: [{ ...notes, with: 'the person' }] } })
      expect(await ask(tree, 'lock-window', { window })).toEqual(DONE)
      expect((await listed())[0]!['hold']).toMatchObject({ holder: 'person', locked: true })
      expect(await ask(tree, 'return-window', { window, did: 'done' })).toEqual(DONE)
      expect((await listed())[0]!['hold']).toEqual({ holder: 'agent', locked: false })

      const help = { command: 'handoff', params: { window: ref, reason: 'Enter the code' } }
      const sent = await tree.cli([
        'send-input',
        '--session',
        session,
        '--text',
        `DO ${JSON.stringify([help])}`,
      ])
      expect(sent.status, sent.stderr).toBe(0)
      await pendingCard(tree, session, 'the hand-off')
      expect((await listed())[0]!['hold']).toMatchObject({ holder: 'person', asked: true })
      expect(await ask(tree, 'return-window', { window, did: 'cannot' })).toEqual(DONE)
      const ended = toolResults(await endedRuns(tree, session, 3))
      expect(ended.at(-1)).toMatch(
        /^done Computer handoff .*the person cannot do it; find another way/u,
      )
      expect((await listed())[0]!['hold']).toEqual({ holder: 'agent', locked: false })

      const kept = spawnSync('grep', ['-rlF', '-D', 'skip', PLAYED_PICTURE, dirname(tree.home)], {
        encoding: 'utf8',
      })
      expect([kept.status, kept.stdout]).toEqual([1, ''])
    })
    expect(exitCode).toBe(0)
  },
)
