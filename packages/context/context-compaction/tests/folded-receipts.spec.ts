import { expect, it } from 'vitest'
import type { CompactionMessage } from '@omne-harness/message'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import {
  assistantMessage,
  entry,
  makeInput,
  pairingsOf,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

function textOf(message: CompactionMessage): string {
  return message.blocks
    .filter(block => block.kind === 'text')
    .map(block => (block.kind === 'text' ? block.text : ''))
    .join('\n')
}

function receiptTrajectory(): Entry[] {
  const calls = [
    { callId: 'c-edit', name: 'edit_file', args: { file_path: '/repo/app/src/a.ts' } },
    { callId: 'c-fail', name: 'bash', args: { command: 'pnpm test' } },
    { callId: 'c-ok', name: 'bash', args: { command: 'pnpm lint' } },
    { callId: 'c-empty', name: 'bash', args: { command: 'cat /repo/README.md' } },
  ]
  const results = [
    toolMessage('c-edit', 'exit code: 1\nTS2322: type mismatch in 2 files'),
    toolMessage('c-fail', 'Error: command exploded\nfailed after 3200 ms'),
    toolMessage('c-ok', 'plain done'),
    toolMessage('c-empty', '   '),
  ]
  const entries: Entry[] = [
    entry('ref_r_01', 1, userMessage('Keep the public API stable; never edit /repo/app/src/a.ts.')),
  ]
  calls.forEach((call, index) => {
    entries.push(
      entry(
        `ref_r_call_${index + 2}`,
        2 + index * 2,
        assistantMessage('', [{ callId: call.callId, name: call.name, arguments: call.args }]),
      ),
    )
    entries.push(entry(`ref_r_res_${index + 2}`, 3 + index * 2, results[index]!))
  })
  for (let index = 0; index < 40; index += 1) {
    entries.push(
      entry(
        `ref_r_fill_${index}`,
        20 + index,
        index % 3 === 0
          ? userMessage(`Follow-up note ${index}: keep the public API stable and never drop logs.`)
          : assistantMessage(
              `Milestone ${index}: fixed parser step with checks=${index} and passed 4 items.`,
            ),
      ),
    )
  }
  return entries
}

it('records micro receipts for failing, erroring, clean, empty and zero-exit tool outcomes', async () => {
  const entries = receiptTrajectory()
  const { request, input } = makeInput({ entries, window: 24_000, archive: 'ses_receipts' })
  const result = await runCompaction(request, {
    configuration: { ...DEFAULT_COMPACTION_CONFIGURATION, receiptMaxShare: 1 },
  })
  expect(result.failure).toBeNull()
  if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
  const text = textOf(result.outcome.message)
  expect(text).toContain('ACT')
  expect(text).toContain('exit=1')
  expect(text).toContain('TS2322')
  expect(text).toContain('2 files')
  expect(text).toContain('err')
  expect(text).toContain('plain done')
  expect(text).toContain('empty')
  expect(input.history.base.kind).toBe('initial')
})

it('links call and result units through base pairings even when the call sits far earlier', async () => {
  const entries: Entry[] = [
    entry('ref_p_01', 1, userMessage('Never touch /repo/app/src/locked.ts without asking.')),
    entry(
      'ref_p_02',
      2,
      assistantMessage('', [
        {
          callId: 'c-far',
          name: 'edit_file',
          arguments: { file_path: '/repo/app/src/far.ts' },
        },
      ]),
    ),
  ]
  for (let index = 0; index < 4; index += 1) {
    entries.push(
      entry(
        `ref_p_head_${index}`,
        3 + index,
        index % 2 === 0
          ? userMessage(`Progress note ${index}: keep /repo/app/src/far.ts in scope.`)
          : assistantMessage(`Milestone ${index}: passed checks=${index}, fixed 3 items.`),
      ),
    )
  }
  entries.push(
    entry(
      'ref_p_result',
      8,
      toolMessage('c-far', 'Exit code: 0\nTS2322 warning in /repo/app/src/far.ts after 120 ms'),
    ),
  )
  for (let index = 0; index < 14; index += 1) {
    entries.push(
      entry(
        `ref_p_fill_${index}`,
        9 + index,
        index % 2 === 0
          ? userMessage(`Follow-up ${index}: keep /repo/app/src/far.ts in scope.`)
          : assistantMessage(`Later milestone ${index}: passed checks=${index}, fixed 2 items.`),
      ),
    )
  }
  const pairings = pairingsOf(entries)
  const { request } = makeInput({
    entries,
    window: 30_000,
    base: { kind: 'initial', pairings } as const,
  })
  const result = await runCompaction(request)
  expect(result.failure).toBeNull()
  if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
  expect(textOf(result.outcome.message)).toContain('[e')
})

it('caps crowded tool receipts by the configured receipt share', async () => {
  const entries: Entry[] = [
    entry(
      'ref_m_01',
      1,
      userMessage('Never drop the audit trail; keep /repo/app/src/main.ts intact.'),
    ),
  ]
  for (let index = 0; index < 36; index += 1) {
    const callId = `m-call-${index}`
    entries.push(
      entry(
        `ref_m_call_${index}`,
        2 + index * 2,
        assistantMessage('', [
          {
            callId,
            name: index % 3 === 0 ? 'edit_file' : 'bash',
            arguments: { file_path: `/repo/app/src/mod_${index}.ts`, command: `step ${index}` },
          },
        ]),
      ),
      entry(
        `ref_m_res_${index}`,
        3 + index * 2,
        toolMessage(
          callId,
          `Exit code: ${index % 2}\nERR_MOD_${index} failed after ${index + 1} ms in /repo/app/src/mod_${index}.ts\n${'log line detail '.repeat(30)}`,
        ),
      ),
    )
  }
  for (let index = 0; index < 120; index += 1)
    entries.push(
      entry(
        `ref_f_${index}`,
        10_000 + index,
        assistantMessage(`Finding ${index}: decided to keep limit_${index}=on after the check.`),
      ),
    )
  const { request } = makeInput({ entries, window: 40_000, archive: 'ses_spine' })
  const bare = entries.filter(item => !item.ref.startsWith('ref_f_'))
  const result = await runCompaction(request)
  expect(result.failure).toBeNull()
  if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
  const text = textOf(result.outcome.message)
  const spineStart = text.indexOf('## Folded Chronological Milestone')
  const mapStart = text.indexOf('## Whole-Timeline Stratified')
  const spine = text.slice(spineStart, mapStart)
  const receiptLines = spine.split('\n').filter(line => line.includes('ACT]:'))
  expect(receiptLines.length).toBeGreaterThan(0)
  // With no findings to tell, the receipts take the room the findings leave.
  const generous = await runCompaction(
    makeInput({ entries: bare, window: 40_000, archive: 'ses_spine' }).request,
  )
  if (generous.outcome?.kind !== 'completed') throw new Error('expected completed')
  const generousText = textOf(generous.outcome.message)
  const generousSpine = generousText.slice(
    generousText.indexOf('## Folded Chronological Milestone'),
    generousText.indexOf('## Whole-Timeline Stratified'),
  )
  const generousReceipts = generousSpine.split('\n').filter(line => line.includes('ACT]:'))
  expect(generousReceipts.length).toBeGreaterThan(receiptLines.length)
})
