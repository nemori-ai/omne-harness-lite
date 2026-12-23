import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { describeCall } from '@omne-harness/tool-contract'

function told(name: string, given: unknown): string {
  const read = readJsonText(JSON.stringify(given), {
    maxBytes: 10_000,
    maxDepth: 12,
    maxItems: 200,
    maxMembers: 200,
    maxStringLength: 5000,
    maxNumberLength: 30,
  })
  if (read.kind !== 'ok') throw new Error(read.kind)
  const { tool, target } = describeCall(name, read.value)
  return target === null ? tool : `${tool}: ${target}`
}
const call = (command: string, params: object, intent?: string) => ({
  command,
  ...(intent === undefined ? {} : { intent }),
  params,
})

describe('what a call says of itself', () => {
  it.each([
    ['Files', call('edit', { path: 'src/a.ts', edits: [] }), 'Files edit: src/a.ts'],
    ['Files', call('find', { path: 'src', pattern: 'digest' }), 'Files find: digest'],
    ['Files', call('patch', { edits: [{ path: 'src/b.ts' }] }), 'Files patch: src/b.ts'],
    ['Shell', call('execute', { script: 'pnpm test' }, 'run it'), 'Shell execute: pnpm test'],
    ['Code', { command: 'execute', path: 'x.ts', input: {} }, 'Code execute: x.ts'],
    ['Web', call('fetch', { url: 'https://a.example/' }), 'Web fetch: https://a.example/'],
    ['Sessions', call('search', { text: ['retries', 'limit'] }), 'Sessions search: retries'],
    ['TodoItems', call('add', { text: 'write the test' }), 'TodoItems add: write the test'],
    ['Ask', call('ask', { questions: ['Which one?'] }), 'Ask ask: Which one?'],
    ['Plugins', call('publish', { id: 'op-1', name: 'clock' }), 'Plugins publish: clock'],
    [
      'Tools',
      call('execute', { name: 'Canvas', command: 'place', arguments: { path: 'a.md' } }),
      'Tools execute: Canvas place a.md',
    ],
    ['Goal', call('show', {}), 'Goal show'],
    ['Goal', call('track', { done: true }, 'say how far it is'), 'Goal track: say how far it is'],
    ['SwitchWorkspace', { directory: '/repo' }, 'SwitchWorkspace: /repo'],
    ['bash', { command: 'ls -la', description: 'list' }, 'bash: ls -la'],
    ['bash', { command: 'ls' }, 'bash: ls'],
    ['Read', { file_path: '/repo/a.ts' }, 'Read: /repo/a.ts'],
    ['Odd', { count: 3 }, 'Odd'],
    ['Odd', 'words', 'Odd'],
    ['Odd', { path: '  ' }, 'Odd'],
  ])('%s %j', (name, given, expected) => {
    expect(told(name, given)).toBe(expected)
  })
})
