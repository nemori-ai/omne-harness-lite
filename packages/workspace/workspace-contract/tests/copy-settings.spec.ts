import { expect, it } from 'vitest'
import { readCopySettings } from '@omne-harness/workspace-contract'

const read = (shared: unknown, local: unknown = null) =>
  readCopySettings({
    shared: shared === null ? null : JSON.stringify(shared),
    local: local === null ? null : JSON.stringify(local),
  })
const NOTHING = { bring: [], prepare: null, check: null }

it.each([
  ['no file', null],
  ['a file that says other things', { conventions: { docs: 'obsidian-vault' } }],
  ['an empty one', { copies: {} }],
])('has nothing written with %s', (_name, shared) => {
  expect(read(shared)).toEqual({ kind: 'read', settings: NOTHING, unknown: [] })
})

it('takes what is written locally before what is shared, name by name, and null takes it back', () => {
  const shared = { copies: { bring: ['.env'], prepare: 'pnpm install', check: 'pnpm test' } }
  expect(read(shared)).toMatchObject({ settings: shared.copies })
  expect(read(shared, { copies: { check: 'pnpm test --run', prepare: null } })).toEqual({
    kind: 'read',
    settings: { bring: ['.env'], prepare: null, check: 'pnpm test --run' },
    unknown: [],
  })
  expect(read(shared, { copies: { bring: null } })).toMatchObject({ settings: { bring: [] } })
})

it('names what it does not know, so that a misspelled command is not taken for none', () => {
  expect(read({ copies: { chek: 'pnpm test' } })).toEqual({
    kind: 'read',
    settings: NOTHING,
    unknown: ['chek'],
  })
})

it.each([
  ['a list', []],
  ['copies that are a text', { copies: 'x' }],
  ['a command that is none', { copies: { check: 3 } }],
  ['an empty command', { copies: { check: ' ' } }],
  ['a path upward', { copies: { bring: ['../.env'] } }],
  ['a path from the root', { copies: { bring: ['/etc/passwd'] } }],
  ['the whole workspace', { copies: { bring: ['.'] } }],
  ['a good path beside a bad one', { copies: { bring: ['.env', '../.env'] } }],
  ['paths that are no list', { copies: { bring: '.env' } }],
])('does not read %s, and says in which file', (_name, written) => {
  expect(read(written)).toMatchObject({ kind: 'unreadable', file: '.omne/workspace.json' })
  expect(read({ copies: {} }, written)).toMatchObject({
    kind: 'unreadable',
    file: '.omne.local/workspace.json',
  })
})

it('does not read what is no JSON, and falls back to neither file', () => {
  const good = JSON.stringify({ copies: { check: 'pnpm test' } })
  expect(readCopySettings({ shared: good, local: '{' })).toMatchObject({
    kind: 'unreadable',
    file: '.omne.local/workspace.json',
  })
})
