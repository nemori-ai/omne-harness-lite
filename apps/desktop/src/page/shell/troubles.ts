import type { PluginFailure } from '@omne-harness/plugin-access'

const KEPT = 20
const SAYS = 240

const words = (thrown: unknown): string => {
  const said =
    thrown instanceof Error
      ? thrown.message === ''
        ? thrown.name
        : `${thrown.name}: ${thrown.message}`
      : typeof thrown === 'string'
        ? thrown
        : safely(thrown)
  const one = said.replace(/\s+/gu, ' ').trim()
  return one.length <= SAYS ? one : `${one.slice(0, SAYS - 1)}…`
}

function safely(thrown: unknown): string {
  try {
    return JSON.stringify(thrown) ?? String(thrown)
  } catch {
    return 'something that cannot be written down'
  }
}

export type Spot = Readonly<{ point: string; key: string; id: string }>

/** What this client has seen go wrong since it started, newest first: the report carries it back as it is. */
export function failureBook(now: () => string = () => new Date().toISOString()) {
  const byPlugin = new Map<string, PluginFailure[]>()
  return {
    told: (plugin: string, spot: Spot, moment: PluginFailure['moment']) => (thrown: unknown) => {
      const kept = byPlugin.get(plugin) ?? []
      byPlugin.set(
        plugin,
        [{ ...spot, moment, when: now(), says: words(thrown) }, ...kept].slice(0, KEPT),
      )
    },
    of: (plugin: string): readonly PluginFailure[] => byPlugin.get(plugin) ?? [],
  }
}
