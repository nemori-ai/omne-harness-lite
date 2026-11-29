import { describe, expect, it } from 'vitest'
import {
  INPUT_SOURCES_EXAMPLE,
  inputSourceGuestForm,
} from '../../../src/rows/session-input-sources/guest-source.ts'

const context = (key: string, plugin = 'courier') => ({
  key,
  plugin,
  bind: () => ({ ports: {}, close: () => undefined }),
})
const source = (over: Record<string, unknown> = {}) => ({
  name: 'courier.parcels',
  label: 'Parcels',
  accepts: { subject: 'member' },
  wake: 'as-requested',
  ...over,
})
const form = (data: unknown, key = 'courier.parcels', plugin = 'courier') =>
  inputSourceGuestForm(data, context(key, plugin))

describe('the guest form of session.input-sources: a source of a plugin', () => {
  it('takes a declaration named under the plugin, by its key, a member only, as the checked declaration', () => {
    const made = form(source())
    expect(made).toEqual(source())
    expect(Object.isFrozen(made)).toBe(true)
    for (const wake of ['always', 'never', 'as-requested'])
      expect(form(source({ wake }))).toMatchObject({ wake })
  })

  it('refuses a name that does not begin with the name of the plugin, saying so', () => {
    expect(() => form(source({ name: 'mail.parcels' }), 'mail.parcels')).toThrow(
      'the source mail.parcels is not named under the plugin: it begins with courier.',
    )
    expect(() => form(source({ name: 'courierx.parcels' }), 'courierx.parcels', 'courier')).toThrow(
      'is not named under the plugin',
    )
    expect(() => form(source({ name: 'session.member' }), 'session.member')).toThrow(
      'is not named under the plugin',
    )
  })

  it('refuses a system subject: a plugin has none', () => {
    const system = { subject: 'system', component: 'goal', screened: true }
    expect(() => form(source({ accepts: system }))).toThrow(
      'a plugin has no system subject: accepts is { subject: "member" }',
    )
  })

  it('refuses a name that is not its key', () => {
    expect(() => form(source(), 'courier.other')).toThrow(
      'the name of the source is not its key courier.other',
    )
  })

  it('refuses what is no declaration, with the reason of the check', () => {
    for (const data of [null, 'courier.parcels', 7, [], {}, source({ accepts: undefined })])
      expect(() => form(data)).toThrow('the data is { name, label, accepts, wake }')
    expect(() => form(source({ name: 'Courier.Parcels' }))).toThrow('is not an input source name')
    expect(() => form(source({ label: ' ' }))).toThrow('has no label')
    expect(() => form(source({ wake: 'sometimes' }))).toThrow('has no wake rule')
    expect(() => form(source({ accepts: { subject: 'robot' } }))).toThrow(
      'names no accepted subject',
    )
  })

  it('the example to copy is a data member the form takes for a plugin named notes', () => {
    const member = JSON.parse(INPUT_SOURCES_EXAMPLE) as { key: string; data: unknown }
    expect(form(member.data, member.key, 'notes')).toEqual(member.data)
  })
})
