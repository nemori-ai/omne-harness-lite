// @module-tag slow
// The members to copy of the session points, the tenant blocks and the prompt, each published by one tenant (C15).
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { standingOf } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { assembleSystemPrompt, type ScopeRef } from '@omne-harness/request-context-contract'
import {
  requestContextKey,
  type RequestContextService,
} from '@omne-harness/request-context-cordis-contract/cordis'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import {
  runtimeContextTenantBlocksKey,
  runtimeContextTenantScopeKey,
  type RuntimeContextTenantBlocksService,
  type RuntimeContextTenantScopeService,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { admitSource, inputSourceName, type SessionId } from '@omne-harness/session-contract'
import {
  sessionBeforeIntakeKey,
  sessionInputSourcesKey,
  sessionKey,
  sessionUtteranceResolverKey,
  type SessionBeforeIntakeService,
  type SessionInputSourcesService,
  type SessionService,
  type SessionUtteranceResolverService,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { sessionWorkIssuerOf, tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { tenantText } from '../../../src/entry/tenant-scope.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const SOURCES = 'session.input-sources'
const PROCESSORS = 'session.before-intake'
const RESOLVER = 'session.utterance-resolver'
const BLOCKS = 'runtime-context.tenant-blocks'
const PROMPT = 'request-context.prompt'
const POINTS = [SOURCES, PROCESSORS, RESOLVER, BLOCKS, PROMPT]
const nameOf = (point: string) => `copy-${point.replaceAll('.', '-')}`

const FOREIGN = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_1123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)

/** One member of a plugin named `name` and its files, from a member to copy written for one named notes. */
function copied(
  example: string,
  name: string,
): { member: { key: string }; files: Record<string, string> } {
  const [first = '{}', ...rest] = example.replaceAll('"notes.', `"${name}.`).split('\n')
  const files: Record<string, string> = {}
  let at: string | undefined
  for (const line of rest) {
    const named = /^(\S+\.js):$/u.exec(line)
    if (named !== null) at = named[1] ?? ''
    else if (at !== undefined) files[at] = `${files[at] ?? ''}${line}\n`
  }
  return { member: JSON.parse(first) as { key: string }, files }
}

const manifest = (name: string, member: object) =>
  JSON.stringify({
    schema: 1,
    name,
    summary: 'One member to copy.',
    server: { members: [member] },
  })

function services(tree: ReleaseTree) {
  const get = <S>(key: string) => tree.scope.get(key) as S
  return {
    sources: get<SessionInputSourcesService>(sessionInputSourcesKey),
    processors: get<SessionBeforeIntakeService>(sessionBeforeIntakeKey),
    resolver: get<SessionUtteranceResolverService>(sessionUtteranceResolverKey),
    blocks: get<RuntimeContextTenantBlocksService>(runtimeContextTenantBlocksKey),
    holder: get<RuntimeContextTenantScopeService>(runtimeContextTenantScopeKey),
    prompt: get<RequestContextService<unknown>>(requestContextKey),
    plugins: get<PluginServerService>(pluginServerKey),
  }
}

/** Publishes the member to copy of each point as a plugin of the tenant, and answers the member by point. */
async function publish(tree: ReleaseTree, tenant: TenantId): Promise<Map<string, string>> {
  const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
  const keys = new Map<string, string>()
  for (const point of POINTS) {
    const standing = standingOf(registry, point, [])
    const { member, files } = copied(
      standing.kind === 'declared' ? (standing.contract.example ?? '') : '',
      nameOf(point),
    )
    keys.set(point, member.key)
    const made = await uploadPlugin(tree.clients.assets, tenant, nameOf(point), {
      'plugin.json': manifest(nameOf(point), member),
      ...files,
    })
    expect(made.outcome, `${point}: ${JSON.stringify(made)}`).toBe('succeeded')
  }
  return keys
}

async function sessionScope(tree: ReleaseTree, tenant: TenantId, session: string): Promise<string> {
  const principal = sessionWorkIssuerOf(tree.env)({ tenant, session: session as SessionId })
  if ('failure' in principal) throw new Error('no session work principal')
  const service = tree.scope.intercept(sessionKey, { caller: 'coordinator' }).get(sessionKey)
  const current = await (service as SessionService).work.readCurrentScope({
    principal: principal.ok,
    tenant,
    session: session as SessionId,
  })
  if (!('ok' in current) || current.ok === null) throw new Error(JSON.stringify(current))
  return current.ok.scope
}

/** A section of the system prompt that renders the variable a tenant put: the words reach a model request. */
async function guide(tree: ReleaseTree, tenant: TenantId, variable: string) {
  const source = { owner: 'plugin', name: 'notes-guide', revision: '1', digest: 'notes-guide-1' }
  const template = `Notes: {{${variable}}}`
  const data = {
    kind: 'section',
    name: 'notes-guide',
    order: '9',
    template,
    uses: [variable],
    source,
  }
  const member = { point: PROMPT, key: 'notes-guide', data }
  const made = await uploadPlugin(tree.clients.assets, tenant, 'notes-guide', {
    'plugin.json': manifest('notes-guide', member),
  })
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
}

function under(ref: string, parent: ScopeRef): ScopeRef {
  const decoded = decodeScopeRef({ ref, parent })
  if (!('ok' in decoded)) throw new Error(`${ref} is not a scope`)
  return decoded.ok
}

const promptNames = (prompt: RequestContextService<unknown>, scope: ScopeRef) => {
  const read = prompt.contributions(scope)
  return read.kind === 'current' ? read.set.contributions.map(each => each.name) : []
}

describe('the members to copy of the session points, the tenant blocks and the prompt, on the release tree', () => {
  it(
    'each published by one tenant is used for that tenant and read by no other; the resolver of the deployment keeps the copy of the resolver out',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const requests: Asked[] = []
      const script = toolCallsByRequest(asked => {
        requests.push(asked)
        return []
      })
      const exitCode = await onReleaseTree({ script }, async tree => {
        const { tenant } = tree.registrar()
        if (!FOREIGN.ok) throw new Error('invalid test identity')
        const other = FOREIGN.value
        const at = services(tree)
        const keys = await publish(tree, tenant)
        const key = (point: string) => keys.get(point) ?? ''
        await guide(tree, tenant, key(PROMPT))
        const probe = under('probe', at.holder.scopeOf(tenant))
        const source = inputSourceName(key(SOURCES))
        const processorsOf = (asker: TenantId) =>
          at.processors.current(asker)?.map(each => each.name) ?? []
        const blocksOf = (asker: TenantId) =>
          at.blocks.current(asker).blocks.map(each => String(each.declaration.key))
        await pollUntil(
          'the copies to be read for the tenant and the copy of the resolver to fail',
          () =>
            Promise.resolve({
              source: at.sources.lookup(source, tenant).kind,
              processors: processorsOf(tenant),
              blocks: blocksOf(tenant),
              resolver: at.plugins.states(tenantText(tenant))?.get(nameOf(RESOLVER))?.kind,
              prompt: promptNames(at.prompt, probe),
            }),
          now =>
            now.source === 'registered' &&
            now.processors.includes(key(PROCESSORS)) &&
            now.blocks.includes(key(BLOCKS)) &&
            now.resolver === 'failed' &&
            now.prompt.includes('notes-guide'),
        )

        const found = at.sources.lookup(source, tenant)
        if (found.kind !== 'registered') throw new Error(JSON.stringify(found))
        expect(admitSource(found.declaration, { kind: 'member' }, { wake: false })).toMatchObject({
          kind: 'admitted',
          source: { name: source, role: 'user', wakes: false },
        })
        expect(at.sources.lookup(source, other)).toEqual({ kind: 'absent' })

        expect(processorsOf(other)).not.toContain(key(PROCESSORS))
        const session = await tree.startSession('hello')
        await pollUntil(
          'the Run of the input to end',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(requests.some(asked => asked.mentions('Notes: Keep each note short.'))).toBe(true)

        const official = at.resolver.current(other)
        expect(official).not.toBeNull()
        expect(at.resolver.current(tenant)).toBe(official)
        expect(at.plugins.states(tenantText(tenant))?.get(nameOf(RESOLVER))).toMatchObject({
          kind: 'failed',
          reason: expect.stringContaining('the key is locked by'),
        })

        expect(blocksOf(other)).not.toContain(key(BLOCKS))
        const principal = tenantScopeIssuerOf(tree.env)(tenant)
        const read = await at.holder.read(principal, tenant, {
          consumer: 'coordinator',
          blocks: [key(BLOCKS) as never],
          needs: [],
        })
        expect(read).toMatchObject({
          ok: {
            entries: [{ key: key(BLOCKS), kind: 'value', value: 3 }],
            missing: { blocks: [], needs: [] },
          },
        })

        const ref = await sessionScope(tree, tenant, session)
        const scope = under(ref, at.holder.scopeOf(tenant))
        const set = at.prompt.contributions(scope)
        if (set.kind !== 'current') throw new Error(JSON.stringify(set))
        expect(set.set.contributions.find(each => each.name === key(PROMPT))).toMatchObject({
          kind: 'variable',
          value: 'Keep each note short.',
        })
        const context = { scope, definition: null, workspace: null, keys: {} }
        expect(assembleSystemPrompt(set.set, context).kind).toBe('rendered')
        const elsewhere = under(ref, at.holder.scopeOf(other))
        expect(promptNames(at.prompt, elsewhere)).not.toContain(key(PROMPT))
      })
      expect(exitCode).toBe(0)
    },
  )
})
