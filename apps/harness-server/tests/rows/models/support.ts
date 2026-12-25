// What the release-tree tests of Models share: how the planned agent calls Models, how its answers
// read, and the Model call a Models call made, as Model keeps it.
import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import { identitiesOf, type CallPurpose } from '@omne-harness/model-tools'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import type { PlannedCall } from '../../support/planned-model.ts'
import {
  historyOf,
  pollUntil,
  textsOf,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'

// Models is resident in the general-purpose definition: the agent calls it directly, never through Tools.
export const models = (
  command: string,
  params: Record<string, unknown> = {},
  intent = command === 'chat' || command === 'decide' ? 'ask another model' : undefined,
): PlannedCall => ({
  tool: 'Models',
  arguments: { command, params, ...(intent === undefined ? {} : { intent }) },
})

/** Sets one item of the settings of a tool for the tenant, as the settings page does. */
export async function setItem(
  tree: ReleaseTree,
  tenant: TenantId,
  tool: string,
  item: string,
  value: boolean | number,
) {
  const { assets } = tree.clients
  const owner = { kind: 'asset', category: 'tool', name: tool } as const
  // The settings of the tools of a new tenant are there once its governance is.
  const described = await pollUntil(
    `the setting ${tool}.${item}`,
    () => assets['describe-setting']({ tenant, owner, item }),
    answer => answer.outcome === 'succeeded',
  )
  if (described.outcome !== 'succeeded') throw new Error(`describe ${item}: ${described.outcome}`)
  const written = await assets['set-setting']({
    tenant,
    owner,
    item,
    operation: randomUUID(),
    expectedRevision: described.body.item.revision,
    value: {
      kind: 'ordinary',
      value:
        typeof value === 'boolean'
          ? { kind: 'boolean', value }
          : { kind: 'number', lexeme: String(value) },
    },
  })
  expect(['succeeded', 'no-change']).toContain(written.outcome)
}

export async function sessionOn(tree: ReleaseTree): Promise<string> {
  const created = await tree.cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  return String((JSON.parse(created.stdout) as { body: { session: string } }).body.session)
}

/** The outcome of a call that went to the background, as the reminder that brings it says it. */
export async function broughtBack(
  tree: ReleaseTree,
  session: string,
  words: string,
): Promise<string> {
  const found = await pollUntil(
    `"${words}" to come back to the session`,
    async () =>
      (await historyOf(tree, session))
        .filter(entry => entry.kind === 'message.system_reminder')
        .map(entry => textsOf(entry).join('\n'))
        .filter(text => text.includes(words)),
    texts => texts.length > 0,
  )
  return found.join('\n')
}

/** The JSON of each answer of one Models command in what the agent was given. */
export function answersOf(said: string, command: string): Record<string, unknown>[] {
  const head = new RegExp(`done Models ${command}[^\\n]*\\n(\\{.*\\})`, 'gu')
  return [...said.matchAll(head)].map(
    match => JSON.parse(match[1] ?? '{}') as Record<string, unknown>,
  )
}

export function listed(said: string): readonly Record<string, unknown>[] {
  const [found] = answersOf(said, 'search')
  return (found?.['models'] ?? []) as Record<string, unknown>[]
}

/** The first model of a kind that can be used now, as Models search lists it. */
export function usable(said: string): string {
  const line = listed(said).find(item => item['usable'])
  if (line === undefined) throw new Error(`no usable model in ${said}`)
  return String(line['model'])
}

/** The Models calls that made a Model call, by the command that made each, as Tool's ledger and Model keep them. */
export async function callsByCommand(
  tree: ReleaseTree,
  tenant: TenantId,
  session: string,
): Promise<Readonly<Record<string, string>>> {
  const calls = toolLedger(tree.storageRoot).filter(
    row => row.tool === 'Models' && row.waits.length > 0,
  )
  const found: Record<string, string> = {}
  // The Model call is derived from the tool call alone: the command comes from its consumer.
  for (const { call } of calls)
    found[(await modelCallOf(tree, tenant, session, call, 'chat')).consumer.purpose] = call
  return found
}

/** The Model call a Models call made, as Model keeps it, read as the work principal of its session. */
export async function modelCallOf(
  tree: ReleaseTree,
  tenant: TenantId,
  session: string,
  call: string,
  purpose: CallPurpose,
) {
  const model = tree.scope.get(modelRuntimeKey)
  if (model === undefined) throw new Error('Model is not here')
  const { reference } = identitiesOf(tenant, session, call, purpose)
  const issued = await toolRuntimeHolder(tree.scope)
    .workPrincipals()
    ?.forSession({ actor: 'coordinator', tenant, session: session as never })
  if (issued === undefined || !('ok' in issued)) throw new Error(JSON.stringify(issued))
  const found = await model.calls.inspect({ principal: issued.ok, tenant, reference })
  if ('failure' in found || found.ok.kind !== 'found') throw new Error(JSON.stringify(found))
  return found.ok.state
}

const ownerOf = (provider: string) =>
  ({ kind: 'asset', category: 'model-provider', name: provider }) as const
export const IMAGE_MODEL = 'openai/gpt-image-2.6-flare'

/** Turns one generation model on for the tenant, as the switch on the models block of the asset page does:
 * the release keeps generation models off until a tenant turns one on. */
export async function turnOnFor(
  tree: ReleaseTree,
  tenant: TenantId,
  provider: string,
  model: string,
): Promise<void> {
  const assets = tree.clients.assets
  const owner = ownerOf(provider)
  const described = await assets['describe-setting']({
    tenant,
    owner,
    item: 'model-switches',
  })
  if (described.outcome !== 'succeeded') throw new Error(`describe: ${described.outcome}`)
  const on = { kind: 'boolean', value: true } as const
  const switches = {
    kind: 'object',
    entries: [
      { key: 'generation', value: { kind: 'object', entries: [{ key: model, value: on }] } },
    ],
  } as const
  const written = await assets['set-setting']({
    tenant,
    owner,
    item: 'model-switches',
    operation: `turn-on-${model.replaceAll('/', '-')}`,
    expectedRevision: described.body.item.revision,
    value: { kind: 'ordinary', value: switches },
  })
  expect(['succeeded', 'no-change']).toContain(written.outcome)
}

/** Turns the OpenRouter image model on for the tenant. */
export async function turnOn(tree: ReleaseTree, tenant: TenantId): Promise<void> {
  return turnOnFor(tree, tenant, 'openrouter', IMAGE_MODEL)
}
