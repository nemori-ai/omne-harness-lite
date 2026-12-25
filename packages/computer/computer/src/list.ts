import {
  listedKey,
  type Denied,
  type KeepOutView,
  type ListChange,
} from '@omne-harness/computer-contract'
import type { AppRun } from './eyes.ts'
import { isForMoney, judgeApp, type Exclusion } from './rules.ts'

export const letInBy = (changes: readonly ListChange[]): ReadonlySet<string> =>
  new Set(changes.filter(({ change }) => change === 'let-in').map(({ key }) => key))

/** The list that holds for a tenant now: what the assembly gives less what the tenant let in, and what it added. */
export function listFor(
  given: readonly Exclusion[],
  changes: readonly ListChange[],
): readonly Exclusion[] {
  const letIn = letInBy(changes)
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
  const reachable = running.filter(({ app }) => judgeApp(app, []).standing !== 'off-limits')
  return {
    apps: reachable.map(({ app, run }) => ({
      key: app.key,
      name: app.name,
      running: run !== null,
    })),
    given: given.map(({ what }) => ({
      key: listedKey(what),
      kind: 'app' in what ? 'app' : 'web-addresses',
      name: 'app' in what ? (names.get(what.app) ?? null) : null,
    })),
    denied: denied.map(({ app, site }) => ({ key: app, name: names.get(app) ?? app, site })),
    lookOnly: reachable
      .filter(({ app }) => judgeApp(app, []).liftable && isForMoney(app))
      .map(({ app: { key, name } }) => ({ key, name })),
  }
}
