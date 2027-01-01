import type { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { consentStanding } from '../../src/entry/plugin-consents.ts'

const TENANT = JSON.stringify({
  organization: 'org_k4j2vshwht4vn1csx586x2djn1',
  account: 'acc_8p306xxbjd51t3fpwrmp4zzg16',
})
const LEAVE = ['deny', 'auto']
const gate = (value: string, choices = LEAVE) => ({
  item: 'session-content',
  kind: 'permission',
  choices: choices.map(each => ({ value: each })),
  effective: { kind: 'value', value },
})
const given = (items: () => Promise<unknown>) =>
  consentStanding(
    { get: () => ({ items }) } as unknown as Context,
    TENANT,
    'views',
    'session-content',
  )

it.each([
  ['a leave that is given', [gate('auto')], 'allowed'],
  ['a leave that is not', [gate('deny')], 'not-allowed'],
  [
    'a leave taken back',
    [{ ...gate('deny'), effective: { kind: 'prohibited', by: 'tenant' } }],
    'not-allowed',
  ],
  [
    'a leave given while no governance declaration interprets it',
    [{ ...gate('auto'), own: 'auto', effective: { kind: 'undeclared' } }],
    'unreadable',
  ],
  ['no such item', [], 'not-allowed'],
  [
    'a gate of that name the plugin declares for its tools',
    [gate('auto', ['deny', 'ask', 'auto'])],
    'not-allowed',
  ],
  ['settings that cannot be read', 'unknown', 'unreadable'],
] as const)('%s stands as %s', async (_name, items, standing) => {
  expect(await given(async () => items)).toBe(standing)
})

it('cannot be told while the settings fail or are away', async () => {
  expect(await given(() => Promise.reject(new Error('away')))).toBe('unreadable')
  const none = { get: () => undefined } as unknown as Context
  expect(await consentStanding(none, TENANT, 'views', 'session-content')).toBe('unreadable')
})
