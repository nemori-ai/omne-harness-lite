// @module-tag slow
import { describe, expect, it } from 'vitest'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../support/release-tree.ts'
import { noticeTable, recordNotices, settledLog, tableLines } from './commit-notices-support.ts'

const ECHO = JSON.stringify({
  command: 'execute',
  intent: 'test call',
  params: { script: 'echo notices' },
})
const script = toolCallsThenText(() => [{ id: 'call_echo', tool: 'Shell', arguments: ECHO }])
const options = { script, permission: 'bypass-permissions' }

const sorted = (kinds: readonly string[]) => [...kinds].sort()

const REPORT = 'call.execution-fact, history.annotated'

// The producer of a call reports its fact on its own, and the turn does not wait for the report:
// its commit lands anywhere after the call is bound, so the turn is compared without those commits.
function everyCallIsReported(lines: readonly string[]): boolean {
  let unreported = 0
  for (const line of lines) {
    if (line.startsWith('call.bound')) unreported += 1
    if (line !== REPORT) continue
    unreported -= 1
    if (unreported < 0) return false
  }
  return unreported === 0
}

/** What one turn cannot do without, in its order. What else a turn commits, and in how many commits, changes with the
 * release: the notices are compared with the log itself, commit by commit. */
const TURN = [
  'session.created',
  'message.user',
  'run.started',
  'session.recovery-input-adopted',
  'message.system_reminder',
  'message.delivered',
  'call.bound',
  'message.assistant',
  'call.bound',
  'message.tool',
  'call.bound',
  'message.assistant',
  'run.terminal',
]

/** Those of the wanted kinds that come in the order wanted, others between them or not. */
function inOrder(batches: readonly (readonly string[])[], wanted: readonly string[]): string[] {
  let at = 0
  for (const kinds of batches) if (wanted[at] !== undefined && kinds.includes(wanted[at]!)) at += 1
  return wanted.slice(0, at)
}

describe('the commit notices of one turn with a tool call', () => {
  it('every revision of the session log has exactly one notice, with its kinds', async () => {
    await onReleaseTree(options, async tree => {
      const recorder = recordNotices(tree.scope)
      try {
        const session = await tree.startSession('call a tool, then answer')
        const batches = await settledLog(tree.storageRoot, session)
        const notices = recorder.notices().filter(notice => notice.session === session)
        const rows = noticeTable(batches, notices, session)
        process.stdout.write(`${tableLines(rows).join('\n')}\n`)
        const kinds = batches.map(batch => batch.kinds.join(', '))
        expect(
          inOrder(
            batches.map(batch => batch.kinds),
            TURN,
          ),
        ).toEqual(TURN)
        expect(everyCallIsReported(kinds)).toBe(true)
        expect(rows.filter(row => row.notices !== 1)).toEqual([])
        for (const batch of batches) {
          const notice = notices.find(item => item.revision === batch.revision)
          expect(sorted(notice?.kinds ?? []), `revision ${batch.revision}`).toEqual(
            sorted(batch.kinds),
          )
          expect(notice?.source.revision, `revision ${batch.revision}`).toBe(batch.revision)
        }
      } finally {
        recorder.stop()
      }
    })
  }, 180_000)

  it('the same commit again is recalled and tells nothing more', async () => {
    await onReleaseTree(options, async tree => {
      const recorder = recordNotices(tree.scope)
      try {
        const session = await tree.startSession('call a tool, then answer')
        await settledLog(tree.storageRoot, session)
        const told = () => recorder.notices().filter(notice => notice.session === session)
        const first = await tree.archive(session)
        if (!('ok' in first)) throw new Error(`the archive: ${JSON.stringify(first)}`)
        // The archive goes on in commits of its own; the second one is asked for once those have ended.
        await pollUntil(
          'the archive to be done',
          async () => told().at(-1)?.kinds ?? [],
          kinds => kinds.length === 1 && kinds[0] === 'control.progress',
        )
        const done = told().length
        const again = await tree.archive(session)
        if (!('ok' in again)) throw new Error(`the archive again: ${JSON.stringify(again)}`)
        expect(again.ok.receipt.revision).toBe(first.ok.receipt.revision)
        await new Promise(resolve => setTimeout(resolve, 500))
        expect(told().length).toBe(done)
        const archived = told().filter(notice => notice.kinds.includes('session.archived'))
        expect(archived.map(notice => notice.revision)).toEqual([first.ok.receipt.revision])
      } finally {
        recorder.stop()
      }
    })
  }, 180_000)
})
