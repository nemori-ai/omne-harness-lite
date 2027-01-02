import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@omne-harness/json-text'
import { expect } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { gateInForce } from '../../support/gate-in-force.ts'
import { cliOk, files, plan, tools, type PlannedCall } from '../../support/planned-model.ts'
import { pollUntil } from '../../support/poll.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, toolResults, type ReleaseTree } from '../../support/release-tree.ts'

export const text = (value: string): JsonValue => ({ kind: 'string', value })
const list = (items: JsonValue[]): JsonValue => ({ kind: 'array', items })
const object = (fields: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(fields).map(([key, value]) => ({ key, value })),
})
export const SHIPPED_DELAYS = [1000, 1000, 1000, 2000, 2000, 5000, 5000, 10_000, 30_000]
export const endpoint = (name: string, gates: readonly (readonly [string, string])[] = []) =>
  object({
    name: text(name),
    transport: text('streamable-http'),
    auth: text('none'),
    gates: list([
      ...gates.map(([id, action]) =>
        object({ id: text(id), title: text(id), actions: list([text(action)]) }),
      ),
      object({ id: text('invoke') }),
    ]),
  })

export function tenantIn(tree: ReleaseTree) {
  const { assets } = tree.clients
  const tenant = tenantOf(savedTenant(tree.home))
  const operation = () => `op-${randomUUID()}`
  const owner = (category: string, name: string) => ({ kind: 'asset', category, name }) as const
  const described = (category: string, name: string, item: string) =>
    assets['describe-setting']({ tenant, owner: owner(category, name), item })
  return {
    described,
    async put(category: string, name: string, body: JsonValue) {
      const asked = { tenant, operation: operation(), category, name, body: body as never }
      const made = await pollUntil(
        `${name} to be made`,
        () => assets['create-asset'](asked),
        ({ outcome }) => outcome !== 'basis-unavailable',
      )
      if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
      return made.body.note
    },
    async set(category: string, name: string, item: string, value: unknown) {
      const at = await described(category, name, item)
      if (at.outcome !== 'succeeded') throw new Error(`${name} ${item}: ${at.outcome}`)
      const set = await assets['set-setting']({
        tenant,
        owner: owner(category, name),
        item,
        operation: operation(),
        expectedRevision: at.body.item.revision,
        value: value as never,
      })
      expect(set.outcome, `${name} ${item}`).toBe('succeeded')
    },
    gateOf: (name: string, gate = 'invoke') =>
      pollUntil(
        `the gate ${gate} of ${name}`,
        () => described('mcp', name, gate),
        answer => gateInForce(answer) !== undefined,
      ),
    /** Every row of the list of settings, page by page. */
    async listed() {
      const rows: string[] = []
      let after: string | null = null
      do {
        const page: Awaited<ReturnType<(typeof assets)['list-settings']>> = await assets[
          'list-settings'
        ]({ tenant, scope: { kind: 'asset' }, after, limit: 100 })
        if (page.outcome !== 'succeeded') throw new Error(`the list answered ${page.outcome}`)
        expect(page.body.completeness).toBe('complete')
        for (const { owner: of, item } of page.body.items)
          rows.push(of.kind === 'asset' ? `${of.category}/${of.name}/${item}` : 'independent')
        after = page.body.next
      } while (after !== null)
      expect(new Set(rows).size).toBe(rows.length)
      return rows
    },
  }
}

/** Sessions of the general agent in one directory that stays over restarts; `earlier` is the first one made. */
export function sessionsIn() {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'many-held-')))
  writeFileSync(join(project, 'a.txt'), 'words of a')
  let place: readonly string[] | undefined
  const made: string[] = []
  const on = (tree: ReleaseTree, session: string) => {
    const ends = (entries: Awaited<ReturnType<typeof historyOf>>) =>
      entries.filter(({ kind }) => kind === 'run.terminal').length
    /** What the calls of one more run answered. */
    async function send(...calls: readonly PlannedCall[]) {
      const before = await historyOf(tree, session)
      await cliOk(tree, ['send-input', '--session', session, '--text', plan(calls)])
      const after = await pollUntil(
        'the run to end',
        () => historyOf(tree, session),
        entries => ends(entries) > ends(before),
      )
      return toolResults(after).slice(toolResults(before).length).join('\n')
    }
    return {
      reads: () => send(files('read', { path: 'a.txt' })),
      looks: (name: string) =>
        send(tools('execute', { name: `mcp__${name}`, command: 'look', arguments: { text: 'x' } })),
    }
  }
  return {
    earlier: (tree: ReleaseTree) => on(tree, made[0]!),
    async fresh(tree: ReleaseTree) {
      if (place === undefined) {
        const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
        place = ['--workspace', String(workspace), '--instance', String(instance)]
      }
      const created = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        ...place,
      ])
      made.push(String(created.body['session']))
      return on(tree, made.at(-1)!)
    },
  }
}

export const searchConfiguration = object({
  engine: text('jina'),
  protocolVersion: { kind: 'number', lexeme: '1' },
  target: text('https://given.example/'),
  options: object({}),
  credentials: list([
    object({ item: text('apiKey'), header: text('authorization'), scheme: text('bearer') }),
  ]),
})
export const numbered = (letter: string, count: number) =>
  Array.from({ length: count }, (_, at) => `${letter}${String(at).padStart(3, '0')}`)
