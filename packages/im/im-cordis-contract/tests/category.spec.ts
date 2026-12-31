import { defineSettings } from '@omne-harness/settings'
import {
  imAccountBodyContract,
  newImAccount,
  PERSON_ITEM,
  readImAccount,
} from '@omne-harness/im-cordis-contract'
import { readJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'

const KEYS = [
  { item: 'appToken', title: 'App-Level Token', hint: '以 xapp- 开头。' },
  { item: 'botToken', title: 'Bot User OAuth Token', hint: '以 xoxb- 开头。' },
]
const slack = { platform: 'slack', form: { title: 'Slack', keys: KEYS, steps: [] } }
const contract = imAccountBodyContract()
const NAMED = {
  capabilityName: 'slack',
  assetRef: 'tenant.im-account.slack',
} as unknown as Parameters<NonNullable<typeof contract.settings>>[1]
const bodyOf = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 9_999,
    maxDepth: 9,
    maxItems: 99,
    maxMembers: 99,
    maxStringLength: 999,
    maxNumberLength: 9,
  })
  if (read.kind !== 'ok') throw new Error('not JSON')
  return read.value
}
const account = {
  platform: 'slack',
  title: 'Slack',
  options: {},
  credentials: KEYS,
}

describe('an account of an IM', () => {
  it('is made of what its platform asks for, and passes its own judgement', () => {
    const body = newImAccount(slack)
    expect(readImAccount(body)).toEqual(account)
    expect(contract.judge(body)).toEqual({ ok: true })
  })

  it.each([
    ['a key written in it', { ...account, credentials: [{ ...KEYS[0], value: 'x' }] }],
    [
      'a key named like the setting of the name',
      { ...account, credentials: [{ ...KEYS[0], item: PERSON_ITEM }] },
    ],
    ['no platform', { ...account, platform: '' }],
    ['more than it may say', { ...account, extra: 1 }],
  ])('is refused with %s', (_, value) => {
    expect(contract.judge(bodyOf(value))).not.toEqual({ ok: true })
  })

  it('asks for the name of the person and each key; the platform is told and cannot be changed', () => {
    const definitions = contract.settings!(newImAccount(slack), NAMED)
    expect(defineSettings(definitions).kind).toBe('defined')
    const items = definitions?.items.map(({ id, sensitivity, default: before, valueSchema }) => [
      id,
      sensitivity,
      before.kind,
      valueSchema['enum'],
    ])
    expect(items).toEqual([
      ['person', 'ordinary', 'absent', undefined],
      ['platform', 'ordinary', 'value', ['slack']],
      ['appToken', 'secret', 'absent', undefined],
      ['botToken', 'secret', 'absent', undefined],
    ])
    const shown = definitions?.items.map(({ presentation }) => presentation.description)
    expect(shown).toContain('以 xapp- 开头。只存本机。')
  })

  it('binds its keys to its platform', () => {
    expect(contract.keys).toEqual({ tag: 'im-account', to: [{ item: 'platform' }] })
  })
})
