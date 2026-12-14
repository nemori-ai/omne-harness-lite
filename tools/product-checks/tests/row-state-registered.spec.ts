import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { collectRepositorySources, REPOSITORY_RULES } from '../src/repository.ts'
import { checkRowStateRegistered, rowStateRegistered } from '../src/rules/row-state-registered.ts'

describe('row-state-registered (W3-4, C3)', () => {
  const snapshot = {
    rows: ['notes', 'notes-access'],
    locality: [
      {
        row: 'notes',
        states: [{ name: 'kept', kind: '视图', scope: '租户', scenario: 'notes-diff' }],
      },
      {
        row: 'notes-access',
        states: [],
      },
    ],
  }

  it('passes when every module-level and closure-captured Map or Set in a row and its imported local package is registered', () => {
    const files = [
      {
        path: 'apps/harness-server/src/rows/notes/index.ts',
        text: `import { createNotesLocal } from '@omne-harness/notes-local'\nexport const notesRow = { row: 'notes', body() { const local = createNotesLocal(); return local } }\n`,
      },
      {
        path: 'packages/notes/notes-local/src/index.ts',
        text: `export function createNotesLocal() {\n  const kept = new Map<string, string>()\n  const perCall = () => { const scratch = new Set<string>(); return scratch.size + kept.size }\n  return { perCall }\n}\n`,
      },
    ]
    expect(checkRowStateRegistered(files, snapshot)).toEqual([])
  })

  it('reports an unregistered Map added in a row or its imported local implementation (negative control)', () => {
    const files = [
      {
        path: 'apps/harness-server/src/rows/notes/index.ts',
        text: `import { createNotesLocal } from '@omne-harness/notes-local'\nconst rogue = new Map<string, number>()\nexport const notesRow = { row: 'notes', body() { return [rogue, createNotesLocal()] } }\n`,
      },
      {
        path: 'packages/notes/notes-local/src/index.ts',
        text: `export function createNotesLocal() {\n  const kept = new Map<string, string>()\n  const forgotten = new Set<string>()\n  return { get: (k: string) => kept.get(k) ?? String(forgotten.has(k)) }\n}\n`,
      },
    ]
    const violations = checkRowStateRegistered(files, snapshot)
    expect(violations).toMatchObject([
      {
        rule: 'row-state-registered',
        path: 'apps/harness-server/src/rows/notes/index.ts',
        line: 2,
      },
      {
        rule: 'row-state-registered',
        path: 'packages/notes/notes-local/src/index.ts',
        line: 3,
      },
    ])
  })

  it('is registered in REPOSITORY_RULES and passes over the whole repository', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url))
    const sources = collectRepositorySources(root)
    expect(REPOSITORY_RULES).toContain(rowStateRegistered)
    expect(rowStateRegistered.check(sources)).toEqual([])
  }, 60_000)
})
