import {
  listedKey,
  type Denied,
  type KeepOutView,
  type ListChange,
} from '@omne-harness/computer-contract'
import type { AppRun } from './eyes.ts'
import { judgeApp, type Exclusion } from './rules.ts'

/** The list that holds for a tenant now: what the assembly gives less what the tenant let in, and what it added. */
export function listFor(
  given: readonly Exclusion[],
  changes: readonly ListChange[],
): readonly Exclusion[] {
  const letIn = new Set(changes.filter(each => each.change === 'let-in').map(({ key }) => key))
  const added = changes.filter(each => each.change === 'keep-out')
  return [
    ...added.map(({ key }): Exclusion => ({ what: { app: key }, by: 'tenant', words: null })),
    ...given.filter(({ what }) => !letIn.has(listedKey(what))),
  ]
}

/** What the person cannot tell from their own changes: what the assembly gave, what they denied, and what they can add. */
export function keepOutView(
  running: readonly AppRun[],
  given: readonly Exclusion[],
  denied: readonly Denied[],
): KeepOutView {
  const names = new Map(running.map(({ app }) => [app.key, app.name]))
  return {
    apps: running
      .filter(({ app }) => judgeApp(app, []).standing !== 'off-limits')
      .map(({ app, run }) => ({ key: app.key, name: app.name, running: run !== null })),
    given: given.map(({ what }) => ({
      key: listedKey(what),
      kind: 'app' in what ? 'app' : 'web-addresses',
      name: 'app' in what ? (names.get(what.app) ?? null) : null,
    })),
    denied: denied.map(({ app, site }) => ({ key: app, name: names.get(app) ?? app, site })),
  }
}
