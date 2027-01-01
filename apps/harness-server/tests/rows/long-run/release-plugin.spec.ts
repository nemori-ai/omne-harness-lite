// @module-tag slow
import { describe, expect, it } from 'vitest'
import { onReleaseTree, onReleaseTreeRuns, toolResults } from '../../support/release-tree.ts'
import { SYSTEM_EXTENSIONS_KEY } from '../../../src/rows/system-extensions/index.ts'
import { listedBy, settledForAll } from '../../support/official-plugins.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { agentThat, ASKED_FIRST, letsItOpen, looks, meets, OPENS, records } from './journey.ts'

describe('long runs as an official Plugin', () => {
  it(
    'what the registry holds with it and not without it is what its manifest lists, and one binding of its tool',
    { timeout: 180_000 },
    async () => {
      const { script } = agentThat([])
      let without: readonly string[] = []
      await onReleaseTree({ script, withoutRows: () => ['long-run'] }, async tree => {
        without = await settledForAll(tree)
      })
      await onReleaseTree({ script }, async tree => {
        const own = await settledForAll(tree)
        const members = await listedBy(tree, 'long-run')
        const more = own.filter(each => !without.includes(each))
        const bindings = more.filter(each => each.startsWith('tool.bindings/'))
        expect(bindings).toHaveLength(1)
        expect(more.filter(each => !bindings.includes(each)).toSorted()).toEqual(
          [
            ...members.map(({ point, key, id = '' }) => `${point}/${key}/${id}`),
            'plugin.plugins/long-run/',
          ].toSorted(),
        )
        expect(without.filter(each => !own.includes(each))).toEqual([])
        const checks = tree.scope.get(SYSTEM_EXTENSIONS_KEY)?.members()
        const order = checks !== undefined && 'ok' in checks ? checks.ok : []
        const owners = order.map(({ implementation }) => implementation.owner)
        const at = (part: string) => owners.findIndex(owner => owner.includes(part))
        expect(at('workspace-copies')).toBeGreaterThanOrEqual(0)
        expect(at('goal-check')).toBeGreaterThan(at('workspace-copies'))
        expect(at('long-run-check')).toBeGreaterThan(at('goal-check'))
      })
    },
  )

  it(
    'taken out, a conversation with a book goes on and ends as any other; put back, the book is there as it was',
    { timeout: 240_000 },
    async () => {
      const { script } = agentThat([
        [OPENS],
        [looks('call-look')],
        [meets('call-met', ['R1'], 'call-look')],
        [],
        [],
        [],
        [],
        [looks('call-look-2')],
        [meets('call-met-2', ['R2'], 'call-look-2')],
        [records('call-words', { words: 'new', aside: '只是催一声' })],
        [],
      ])
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        withoutRows: (run: number) => (run === 1 ? ['long-run'] : []),
      } as const
      let session = ''
      const asked = (entries: Parameters<typeof reminders>[0]) =>
        reminders(entries).filter(text => text.includes(ASKED_FIRST)).length
      await onReleaseTreeRuns(options, [
        async tree => {
          session = await tree.startSession('把首页弄快', 'general-purpose')
          await letsItOpen(tree, session)
          expect(asked(await endedRuns(tree, session, 1))).toBe(1)
        },
        async tree => {
          await sendInput(tree, session, '接着做')
          expect(asked(await endedRuns(tree, session, 2))).toBe(1)
        },
        async tree => {
          await sendInput(tree, session, '再接着做')
          const entries = await endedRuns(tree, session, 3)
          expect(asked(entries)).toBe(2)
          expect(toolResults(entries).at(-1)).toContain('Nothing is open.')
        },
      ])
    },
  )
})
