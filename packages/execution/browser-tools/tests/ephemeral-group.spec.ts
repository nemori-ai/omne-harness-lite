import { describe, expect, it } from 'vitest'
import { browserEphemeralGroup, type GroupFields } from '../src/ephemeral-group.ts'

const cases = [
  ['open with a tab and a go', 'open', { tab: '1.1', go: 'reload' }, 'browser:open:1.1'],
  ['open with a tab and no go', 'open', { tab: '1.1' }, undefined],
  ['open with a go and no tab', 'open', { go: 'reload' }, undefined],
  ['open with neither tab nor go', 'open', {}, undefined],
  ['find with a tab', 'find', { tab: '1.1' }, 'browser:find:1.1'],
  ['find without a tab', 'find', {}, undefined],
  ['act with a tab', 'act', { tab: '1.1' }, 'browser:act:1.1'],
  ['act without a tab', 'act', {}, undefined],
  ['shot with a tab', 'shot', { tab: '1.1' }, 'browser:shot:1.1'],
  ['shot without a tab', 'shot', {}, undefined],
  ['tabs with no close', 'tabs', {}, 'browser:tabs:all'],
  ['tabs with a close', 'tabs', { close: '1.1' }, 'browser:tabs:1.1'],
  ['read a page', 'read', { tab: '1.1' }, 'browser:read:1.1:text:page'],
  [
    'read a structure',
    'read',
    { tab: '1.1', what: 'structure' },
    'browser:read:1.1:structure:page',
  ],
  ['read an unknown what', 'read', { tab: '1.1', what: 'other' }, 'browser:read:1.1:text:page'],
  ['read a scope', 'read', { tab: '1.1', scope: '1.1~1~2' }, 'browser:read:1.1:text:1.1~1~2'],
  ['read with a cursor', 'read', { tab: '1.1', cursor: 'c2' }, undefined],
  ['read without a tab', 'read', {}, undefined],
  ['read without a tab and with a cursor', 'read', { cursor: 'c2' }, undefined],
  ['an unknown command', 'close', { tab: '1.1' }, undefined],
] as const satisfies readonly (readonly [string, string, GroupFields, string | undefined])[]

describe('browserEphemeralGroup', () => {
  it.each(cases)('%s', (_name, command, fields, expected) => {
    expect(browserEphemeralGroup(command, fields)).toBe(expected)
  })
})
