import { empty as emptyRegistry, type Registry } from '@omne-harness/dynamis'
import { describe, expect, it } from 'vitest'
import {
  createExtensionSights,
  type ExtensionSightPorts,
} from '../../../src/rows/tool-bindings/extension-points.ts'

const REPORT = {
  client: 'desktop-1',
  plugins: [{ name: 'tidy', version: 'v1', state: 'loaded', reason: null }],
  points: [{ name: 'notes.card', summary: 'How a note is drawn.' }],
  parts: [
    { name: 'notes.send', label: 'send', summary: 'sends it', depths: ['style'], within: null },
  ],
} as const

function world() {
  let registry: Registry | undefined = emptyRegistry
  let reports: 'gone' | readonly (typeof REPORT)[] = [REPORT]
  const asked: string[] = []
  const listeners = new Set<(registry: Registry) => void>()
  const ports: ExtensionSightPorts = {
    registry: () => registry,
    async reportsOf(tenant) {
      asked.push(tenant)
      return reports === 'gone' ? undefined : reports
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    process: 'abcd',
  }
  return {
    ports,
    asked,
    listeners,
    set(next: Registry | undefined) {
      registry = next
      if (next !== undefined) for (const listener of listeners) listener(next)
    },
    noReports: () => (reports = 'gone'),
  }
}

describe('what a call of OmneExtensionPoints sees', () => {
  it('asks as the tenant the call acts for: the scope is that tenant, and so are the clients', async () => {
    const w = world()
    const sight = createExtensionSights(w.ports).of('tenant-a')
    expect(sight.scope).toEqual(['tenant', 'tenant-a'])
    expect(await sight.clients()).toEqual([REPORT])
    expect(w.asked).toEqual(['tenant-a'])
  })

  it('reads the registry at each call, and says it is unavailable when the tree is not there', () => {
    const w = world()
    const sight = createExtensionSights(w.ports).of('tenant-a')
    expect(sight.server()).toBe(emptyRegistry)
    w.set(undefined)
    expect(sight.server()).toBe('unavailable')
  })

  it('finds the title a member gave itself among the members of the version that put it', () => {
    const w = world()
    const members = [
      {
        point: 'shell.pages',
        key: '',
        id: 'weather',
        title: '天气',
        module: 'p.js',
        export: 'page',
      },
      { point: 'skill.skills', key: 'notes', directory: 'notes' },
    ]
    const sights = createExtensionSights({
      ...w.ports,
      membersOf: (tenant, fiber) =>
        tenant === 'tenant-a' && fiber === 'plugin:weather' ? members : undefined,
    })
    const sight = sights.of('tenant-a')
    expect(sight.memberTitle?.('plugin:weather', 'shell.pages', '', 'weather')).toBe('天气')
    expect(sight.memberTitle?.('plugin:weather', 'skill.skills', 'notes', '')).toBeUndefined()
    expect(sight.memberTitle?.('plugin:other', 'shell.pages', '', 'weather')).toBeUndefined()
    expect(sight.memberTitle?.('plugin:weather', 'shell.sidebar', '', 'weather')).toBeUndefined()
    // The members are of the version this tenant holds: another tenant's plugin of the same name is not it.
    expect(
      sights.of('tenant-b').memberTitle?.('plugin:weather', 'shell.pages', '', 'weather'),
    ).toBeUndefined()
  })

  it('says the clients are unavailable when the reports are not there, not that none is connected', async () => {
    const w = world()
    w.noReports()
    expect(await createExtensionSights(w.ports).of('tenant-a').clients()).toBe('unavailable')
  })

  it('counts a revision for each change of the registry, the same for every tenant, and tells what changed', () => {
    const w = world()
    const sights = createExtensionSights(w.ports)
    const first = sights.of('tenant-a').revisions.current()
    expect(first).toMatch(/^abcd\.\d+$/u)
    w.set(emptyRegistry)
    const second = sights.of('tenant-b').revisions.current()
    expect(second).not.toBe(first)
    expect(sights.of('tenant-a').revisions.current()).toBe(second)
    expect(sights.of('tenant-a').revisions.since(first)).not.toBe('unknown')
    expect(sights.of('tenant-a').revisions.since('zzzz.1')).toBe('unknown')
  })

  it('stops listening to the registry when it is closed', () => {
    const w = world()
    const sights = createExtensionSights(w.ports)
    expect(w.listeners.size).toBe(1)
    sights.close()
    expect(w.listeners.size).toBe(0)
  })
})
