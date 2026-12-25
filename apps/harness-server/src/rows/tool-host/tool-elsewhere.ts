import type { Context } from '@deepseek-ai/cordis'
import type { CategoryElsewhere, ElsewhereEntry, ElsewhereListing } from '@omne-harness/assets'
import { deployment, list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import { toolGatesOf, type ToolDefinition } from '@omne-harness/tool-contract'
import {
  TOOL_ENTRY_SOURCES_POINT,
  type ToolEntrySource,
  type ToolMessageContentBlock,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import { GUEST_TOOL_CATEGORY } from '@omne-harness/tool-host-local'
import { entrySourceScope } from '../../entry/tool-entry-sources.ts'
import { registrantOf } from '../../entry/tool-release.ts'

const BODY_LIMITS = {
  maxBytes: 262_144,
  maxDepth: 64,
  maxItems: 4096,
  maxMembers: 1024,
  maxStringLength: 65_536,
  maxNumberLength: 64,
}

type Given = Readonly<{ entry: ToolSourceEntry; prefix: string }>
type Read = Readonly<{ given: readonly Given[]; completeness: ElsewhereListing['completeness'] }>
const UNREAD: Read = { given: [], completeness: 'partial' }

/** The tools the code of the plugins of this tenant gives now, each with the prefix of the member that gives it. */
async function givenOf(ctx: Context, tenantRef: string): Promise<Read> {
  const tenant = tenantCodec.parse(tenantRef)
  const registrant = registrantOf(ctx)
  const tree = ctx.get(dynamisKey, false) as DynamisService | undefined
  if (!tenant.ok || registrant === undefined || tree === undefined) return UNREAD
  const access = { tenant: tenant.value, principal: registrant.principal }
  const sources = list<ToolEntrySource<unknown, ToolMessageContentBlock>>(
    tree.registry(),
    TOOL_ENTRY_SOURCES_POINT,
    null,
    entrySourceScope(access),
  )
  if (sources.kind !== 'read') return UNREAD
  // A source of the deployment gives no tool of a plugin: what it cannot tell leaves nothing out here.
  const putByTenant = sources.items.filter(({ entry }) => entry.scope.length > deployment.length)
  const listed = await Promise.all(
    putByTenant.map(async ({ entry: { item: source } }) => {
      const read = await source.list(access).catch(() => undefined)
      return read === undefined || 'failure' in read
        ? undefined
        : read.ok.entries.map(entry => ({ entry, prefix: source.prefix }))
    }),
  )
  const given = listed
    .flatMap(entries => entries ?? [])
    .filter(
      ({ entry }) =>
        entry.capability.category === GUEST_TOOL_CATEGORY &&
        entry.availability.kind === 'available',
    )
  return { given, completeness: listed.includes(undefined) ? 'partial' : 'complete' }
}

/** The tools the code of the plugins of this tenant gives now. */
export async function pluginToolsOf(
  ctx: Context,
  tenantRef: string,
): Promise<readonly ToolSourceEntry[]> {
  return (await givenOf(ctx, tenantRef)).given.map(({ entry }) => entry)
}

const plain = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))

/** A tool a plugin gives, as the tool category shows one: what it does, what it takes and the gate it is under. */
function shownOf(definition: ToolDefinition, plugin: string) {
  const command = definition.kind === 'commands' ? definition.commands[0] : undefined
  const summary = command?.summary ?? definition.description
  const parameters =
    command?.parameters.kind === 'declared' ? plain(command.parameters.value.schema) : null
  const release = command?.release
  const gate = release !== undefined && 'gate' in release ? release.gate : null
  const gateTitle = toolGatesOf(definition).find(each => each.id === gate)?.title ?? gate
  return { summary, gateTitle, body: { name: definition.name, plugin, summary, gate, parameters } }
}

function entryOf({ entry, prefix }: Given): ElsewhereEntry | undefined {
  const plugin = entry.capability.name
  const { summary, gateTitle, body } = shownOf(entry.definition, plugin)
  const read = readJsonText(JSON.stringify(body), BODY_LIMITS)
  if (read.kind !== 'ok') return undefined
  return {
    name: entry.definition.name,
    from: `${GUEST_TOOL_CATEGORY}:${plugin}`,
    via: { point: TOOL_ENTRY_SOURCES_POINT, key: prefix },
    summary: {
      title: entry.definition.name,
      description: summary,
      facts: [
        { name: '来自', text: `插件「${plugin}」` },
        ...(gateTitle === null ? [] : [{ name: '权限', text: gateTitle }]),
      ],
    },
    body: read.value,
  }
}

/** The tools of the tool category that no holding keeps: those the plugins of a tenant give. */
export function pluginToolsElsewhere(ctx: Context): CategoryElsewhere {
  return {
    async list(tenantRef) {
      const { given, completeness } = await givenOf(ctx, tenantRef)
      const entries = given.map(entryOf)
      return {
        entries: entries.filter(entry => entry !== undefined),
        completeness: entries.includes(undefined) ? 'partial' : completeness,
      }
    },
  }
}
