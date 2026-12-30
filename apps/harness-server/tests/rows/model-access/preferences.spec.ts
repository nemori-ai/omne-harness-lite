// @module-tag slow
import { describe, expect, it } from 'vitest'
import { RELEASE_ENABLED_MODELS } from '../../../src/assets/release-models.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { otherTenant } from '../../self-extension/support.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { cliOk } from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Listed = Readonly<{
  route: string
  selectable: boolean
  reasons: readonly string[]
  enabled?: boolean
  defaultReasoningEffort?: string
}>

async function listOf(cli: ReleaseTree['cli']): Promise<readonly Listed[]> {
  const printed = await pollUntil(
    'model/v1 to answer',
    async () => {
      const ran = await cli(['list-models'])
      return JSON.parse(ran.stdout || '{}') as { outcome?: string; body?: { models?: Listed[] } }
    },
    answer => answer.outcome !== undefined,
  )
  expect(printed.outcome).toBe('succeeded')
  return printed.body?.models ?? []
}

describe('a tenant chooses which models of the provider are on (C4, C5, C10)', () => {
  it(
    'starts with the release default, follows the tenant’s switches, and leaves another tenant as it was',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await settledSession(tree, 'hello')
        const first = await listOf(tree.cli)
        const routes = (models: readonly Listed[]) => models.map(model => model.route).toSorted()
        const releaseDefault = first.filter(model => RELEASE_ENABLED_MODELS.has(model.route))
        expect(releaseDefault.length).toBeGreaterThan(0)
        expect(routes(first.filter(model => model.selectable))).toEqual(routes(releaseDefault))
        // Every chat model outside the release default starts off, the one OpenAI serves itself too.
        const off = first.filter(model => model.enabled === false)
        expect(routes(off)).toEqual(
          routes(first.filter(model => !RELEASE_ENABLED_MODELS.has(model.route))),
        )
        expect(off.filter(model => model.route === 'gpt-6-luna')).toHaveLength(1)
        for (const model of off) expect([model.selectable, model.reasons]).toEqual([false, []])

        await setModelSwitches(tree, { 'openai/gpt-6.1-sol': true, 'openai/gpt-6.2-sol': false })
        const after = await listOf(tree.cli)
        const of = (route: string) => after.find(model => model.route === route)
        expect(of('openai/gpt-6.1-sol')).toMatchObject({ selectable: true, enabled: true })
        expect(of('openai/gpt-6.2-sol')).toMatchObject({ selectable: false, enabled: false })

        const other = await otherTenant(tree)
        const theirs = await listOf(other.cli)
        expect(theirs.find(model => model.route === 'openai/gpt-6.1-sol')).toMatchObject({
          enabled: false,
        })
        expect(theirs.find(model => model.route === 'openai/gpt-6.2-sol')).toMatchObject({
          enabled: true,
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a model turned off is not sent a request, and a session cannot select it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const sentTo: string[] = []
      const script = toolCallsThenText(asked => {
        sentTo.push(asked.model)
        return []
      })
      const exitCode = await onReleaseTree({ script }, async tree => {
        const session = await settledSession(tree, 'hello')
        // Which one a session starts with is the release's to choose.
        const model = sentTo[0]!
        await setModelSwitches(tree, { [model]: false })
        const tenant = tenantOf(savedTenant(tree.home))
        const refused = await tree.clients.session['select-model']({
          tenant,
          session,
          controlId: 'select-off',
          model,
        })
        expect(refused).toMatchObject({ outcome: 'invalid', body: { reason: 'excluded' } })
        const before = tree.modelAuthorizations().length
        const words = 'this one should not reach the model'
        await cliOk(tree, ['send-input', '--session', session, '--text', words])
        await pollUntil(
          'the round of those words to end',
          () => historyOf(tree, session),
          entries => entries.filter(entry => entry.kind === 'run.terminal').length === 2,
        )
        expect(tree.modelAuthorizations().length).toBe(before)
      })
      expect(exitCode).toBe(0)
    },
  )

  it.each([
    ['every model is turned off', 'every', 1],
    ['the one it uses is turned off: each of two inputs in a row', 'used', 2],
  ] as const)(
    'a round ends as failed, saying the model is off, and is tried again with the words once it is on, where %s',
    { tags: ['slow'], timeout: 300_000 },
    async (_case, which, inputs) => {
      const sentTo: string[] = []
      const script = toolCallsThenText(asked => {
        sentTo.push(asked.model)
        return []
      })
      const exitCode = await onReleaseTree({ script }, async tree => {
        const session = await settledSession(tree, 'hello')
        const used = sentTo[0]!
        const on = (await listOf(tree.cli)).filter(model => model.selectable)
        const off = which === 'every' ? on.map(model => model.route) : [used]
        await setModelSwitches(tree, Object.fromEntries(off.map(route => [route, false])))
        const before = tree.modelAuthorizations().length
        const ends = async () =>
          (await historyOf(tree, session)).filter(entry => entry.kind === 'run.terminal')
        for (let at = 1; at <= inputs; at += 1) {
          await cliOk(tree, ['send-input', '--session', session, '--text', `words ${at}`])
          const all = await pollUntil('that round to end', ends, found => found.length === 1 + at)
          expect(JSON.stringify(all.at(-1))).toContain('model not-enabled')
        }
        expect(tree.modelAuthorizations().length).toBe(before)

        await setModelSwitches(tree, Object.fromEntries(off.map(route => [route, true])))
        const { terminal } = (await ends()).at(-1)!.payload as { terminal: { run: string } }
        await tree.clients.session['retry-run']({
          tenant: tenantOf(savedTenant(tree.home)),
          session,
          controlId: 'retry-1',
          run: terminal.run,
        })
        const all = await pollUntil(
          'the round tried again',
          ends,
          found => found.length > 1 + inputs,
        )
        expect(all.at(-1)!.payload).toMatchObject({ terminal: { outcome: 'completed' } })
        expect(tree.modelAuthorizations().length).toBeGreaterThan(before)
      })
      expect(exitCode).toBe(0)
    },
  )
})
