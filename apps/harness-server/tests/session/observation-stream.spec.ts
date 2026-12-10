// @module-tag slow
// Real waits on the release tree: the observation idles, then a reply streams on the gateway's own clock.
import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { SessionObservationFrame } from '@omne-harness/session-observation'
import { onReleaseTree } from '../support/release-tree.ts'
import { loginAccess } from '../model/public-stream-support.ts'
import { emptySession, openObservation, sendInput, timedReply } from './observation-support.ts'

const REPLY_MS = 1500

const valueText = (frame: SessionObservationFrame): string =>
  frame.kind === 'snapshot' || frame.kind === 'delta' ? writeJsonText(frame.value) : ''

type Seen = Readonly<{ at: number; frame: SessionObservationFrame }>

describe('session observation of a reply nobody holds open', () => {
  it('streams a short reply sent after the observation idled: its content comes before the reply is committed', async () => {
    const options = { script: timedReply(REPLY_MS, 'Streaming', ' done.') }
    await onReleaseTree(options, async tree => {
      const access = await loginAccess(tree)
      const session = await emptySession(tree)
      const commits: { at: number; kinds: readonly string[] }[] = []
      tree.scope.on(
        'session-cordis-contract/committed',
        (_tenant, committed, _revision, _source, kinds) => {
          if (committed === session) commits.push({ at: performance.now(), kinds })
        },
      )
      const controller = new AbortController()
      const opened = await openObservation(tree, access, session, controller.signal)
      if (opened.kind !== 'opened') throw new Error(`open answered ${opened.kind}`)
      const seen: Seen[] = []
      let finished: { value: unknown } | undefined
      let wake = (): void => undefined
      const reading = (async () => {
        for (;;) {
          const step = await opened.frames.next()
          if (step.done === true) finished = { value: step.value }
          else seen.push({ at: performance.now(), frame: step.value })
          wake()
          if (step.done === true) return
        }
      })()
      const until = async (found: (entries: readonly Seen[]) => boolean): Promise<void> => {
        while (!found(seen)) {
          if (finished !== undefined) throw new Error(`ended: ${String(finished.value)}`)
          await new Promise<void>(resolve => {
            wake = resolve
          })
        }
      }
      await until(entries => entries.filter(entry => entry.frame.kind === 'refreshing').length >= 2)
      const sent = performance.now()
      await sendInput(tree, session, 'answer in one short reply')
      const runAt = (entries: readonly Seen[]): number =>
        entries.findIndex(entry => entry.frame.kind === 'state' && entry.frame.run !== null)
      await until(entries => runAt(entries) >= 0)
      await until(entries =>
        entries
          .slice(runAt(entries))
          .some(entry => entry.frame.kind === 'state' && entry.frame.run === null),
      )
      controller.abort()
      await reading

      const committed = commits.find(commit => commit.kinds.includes('message.assistant'))
      const bound = commits.find(commit => commit.kinds.includes('call.bound'))
      const content = seen.filter(entry => valueText(entry.frame) !== '')
      const timeline = {
        boundAfterSend: Math.round((bound?.at ?? NaN) - sent),
        replyCommittedAfterBound: Math.round((committed?.at ?? NaN) - (bound?.at ?? NaN)),
        contentAfterBound: content.map(entry => Math.round(entry.at - (bound?.at ?? NaN))),
        kinds: seen.filter(entry => entry.at > sent).map(entry => entry.frame.kind),
        commits: commits.map(commit => [Math.round(commit.at - sent), ...commit.kinds]),
      }
      expect(committed, JSON.stringify(timeline)).toBeDefined()
      const before = content.filter(entry => entry.at < (committed?.at ?? 0))
      expect(
        before.map(entry => valueText(entry.frame)).join(''),
        JSON.stringify(timeline),
      ).toContain('Streaming')
      expect(content.map(entry => valueText(entry.frame)).join('')).toContain(' done.')
    })
  })
})
