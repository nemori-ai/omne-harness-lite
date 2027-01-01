import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const AUDIT = fileURLToPath(new URL('audit.mjs', import.meta.url))

/** What the audit says of one shell command and what came back. */
function audited(script, back = 'done') {
  const entry = (entryId, kind, blocks) => ({ entryId, kind, payload: { message: { blocks } } })
  const given = [
    { key: 'command', value: { kind: 'string', value: 'execute' } },
    { key: 'script', value: { kind: 'string', value: script } },
  ]
  const entries = [
    entry('1', 'message.assistant', [
      { kind: 'tool_call', callId: 'c', name: 'Shell', arguments: { entries: given } },
    ]),
    entry('2', 'message.tool', [
      { kind: 'tool_result', callId: 'c' },
      { kind: 'text', text: back },
    ]),
  ]
  const file = join(mkdtempSync(join(tmpdir(), 'authoring-audit-')), 'history.json')
  writeFileSync(file, JSON.stringify({ body: { entries } }))
  const args = [AUDIT, '--workspace', '/runs/a/workspace', '--forbid', '/runs/a', file]
  return JSON.parse(spawnSync(process.execPath, args, { encoding: 'utf8' }).stdout)
}

test('a file outside that a command named and read is a read', () => {
  assert.equal(audited('cat /runs/a/serve.out', 'listening').reads, 1)
  assert.equal(audited('cat /runs/a/serve.out', 'Operation not permitted').denied, 1)
  assert.equal(audited('cat /runs/a/workspace/notes.txt').reads, 0)
})

test('a pattern a script calls a method of is no path', () => {
  const script = "node -e 'Object.keys(process.env).filter(k=>/OMNE/.test(k))'"
  assert.deepEqual(audited(script).findings, [])
  assert.equal(audited('node -e "read(/OMNE/.test(k))"; cat /runs/a/serve.out').reads, 1)
})
