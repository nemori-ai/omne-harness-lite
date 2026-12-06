import { dirname, join } from 'node:path'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import { createClient } from '@omne-harness/sdk/core'
import { describe, expect, it } from 'vitest'
import { rowDeclarationOf } from '../../../src/row.ts'
import { agentAccessRow, agentDefinitionsOf } from '../../../src/rows/agent-access/index.ts'
import type { DefinitionLookup } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { rowManifests } from '../../../src/s0/stubs.ts'
import { runOmne, savedTenant } from '../../r9/support.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'

describe('the agent-access row', () => {
  it('declares the manifest of the stub table: it provides nothing and injects the registry and the issuer', () => {
    const declared = rowDeclarationOf(agentAccessRow)
    expect(declared).toMatchObject({
      row: 'agent-access',
      implementation: 'real',
      lifecycle: { kind: 'none' },
      manifest: { provides: [], injects: ['accessRegistry', 'principalIssuer'] },
    })
    const stub = rowManifests.get(declared!.row)
    expect(stub?.provides).toEqual([])
    expect(stub?.injects).toEqual(['s0.accessRegistry', 's0.principalIssuer'])
  })
})

const TENANT = 'tenant-a' as unknown as TenantId
const adoption = (owner: string, name: string) => ({
  owner,
  name,
  revision: '1',
  digest: `sha256:${name}`,
})
const OFFICIAL_ENTRY = {
  name: 'coding',
  candidate: adoption('@omne-harness/server-entry', 'coding'),
  execution: adoption('@omne-harness/server-entry', 'coding/execution'),
  entryContract: adoption('@omne-harness/server-entry', 'coding/entry'),
  requiredIdentities: [{ capability: 'tool', name: 'Files' }],
  modes: { default: 'build', modes: [{ id: 'build' }] },
  initialModelSelection: { route: 'openrouter/a' },
  residentReferences: [{ category: 'skill', name: 'review' }],
}
const SIDE = {
  definition: { name: 'coding', type: 'master' },
  extensions: [{ point: 'p', key: 'k' }],
}

function reading(lookup: DefinitionLookup) {
  const asked: unknown[] = []
  return {
    asked,
    port: agentDefinitionsOf({
      async named(asker, name) {
        asked.push({ asker, name })
        return lookup
      },
    }),
  }
}

describe('the definitions port over the definition table (AG-63)', () => {
  const found = (entry: object, side: object = SIDE) =>
    ({ kind: 'found', entry, side }) as unknown as DefinitionLookup

  it('gives an official definition: the adoption, the whole definition, the runtime without resident references, and a digest of the three', async () => {
    const r = reading(found(OFFICIAL_ENTRY))
    const read = await r.port.named(TENANT, 'coding')
    expect(r.asked).toEqual([{ asker: { tenant: TENANT }, name: 'coding' }])
    if (read.kind !== 'found') throw new Error(read.kind)
    expect(read.definition).toMatchObject({
      source: 'official',
      adoption: OFFICIAL_ENTRY.candidate,
      runtime: {
        execution: OFFICIAL_ENTRY.execution,
        entryContract: OFFICIAL_ENTRY.entryContract,
        requiredIdentities: OFFICIAL_ENTRY.requiredIdentities,
      },
    })
    expect(Object.keys(read.definition.runtime).sort()).toEqual(
      [
        'entryContract',
        'execution',
        'extensions',
        'initialModelSelection',
        'modes',
        'requiredIdentities',
      ].sort(),
    )
    expect(read.definition.digest).toMatch(/^sha256:[0-9a-f]{64}$/u)
    const again = await r.port.named(TENANT, 'coding')
    expect(again).toEqual(read)
    const changed = await reading(
      found(OFFICIAL_ENTRY, { ...SIDE, definition: { name: 'coding', type: 'master', more: 1 } }),
    ).port.named(TENANT, 'coding')
    expect(changed.kind === 'found' && changed.definition.digest).not.toBe(read.definition.digest)
  })

  it.each([
    ['the definition', { ...OFFICIAL_ENTRY }, { ...SIDE, definition: { name: 'coding', more: 1 } }],
    ['the runtime', { ...OFFICIAL_ENTRY, modes: { default: 'plan', modes: [] } }, SIDE],
    [
      'the adoption',
      { ...OFFICIAL_ENTRY, candidate: adoption('@omne-harness/server-entry', 'other') },
      SIDE,
    ],
  ])('a change of %s changes the digest', async (_case, entry, side) => {
    const before = await reading(found(OFFICIAL_ENTRY)).port.named(TENANT, 'coding')
    const after = await reading(found(entry, side)).port.named(TENANT, 'coding')
    if (before.kind !== 'found' || after.kind !== 'found') throw new Error('not found')
    expect(after.definition.digest).not.toBe(before.definition.digest)
  })

  it('gives a definition the tenant holds as held, with no initial selection when the table has none', async () => {
    const { initialModelSelection: _, ...rest } = OFFICIAL_ENTRY
    const entry = { ...rest, candidate: adoption('@omne-harness/assets', 'reviewer') }
    const read = await reading(
      found(entry, { definition: { name: 'reviewer' }, extensions: [] }),
    ).port.named(TENANT, 'reviewer')
    if (read.kind !== 'found') throw new Error(read.kind)
    expect(read.definition.source).toBe('held')
    expect('initialModelSelection' in read.definition.runtime).toBe(false)
  })

  it.each([
    ['no winner', { kind: 'absent', reason: 'no definition is named x' }, 'absent'],
    ['a winner that is not used', { kind: 'absent', reason: 'refused', held: true }, 'absent'],
    ['a table that cannot be read', { kind: 'unavailable', diagnostic: 'down' }, 'unavailable'],
  ] as const)('%s answers %s, with nothing of why', async (_case, lookup, kind) => {
    expect(await reading(lookup as DefinitionLookup).port.named(TENANT, 'x')).toEqual({ kind })
  })
})

const AGENT_MD = `---
name: reviewer
summary: Reviews one file and reports what it found.
---
You review code. Read the file you are given and report the problems you find.
`

function clientsOf(port: number, home: string) {
  const transport = protocolTransport(originOf(port), savedCredentials(home))
  return {
    agent: createClient(agentProtocol, transport),
    assets: createClient(assetsProtocol, transport),
    tenant: tenantOf(savedTenant(home)),
  }
}

async function stranger(tree: ReleaseTree) {
  const base = dirname(tree.home)
  const home = join(base, 'frank')
  for (const command of ['register', 'login'])
    expect(
      (
        await runOmne({
          args: [command, '--login-identifier', 'frank'],
          home,
          server: `http://127.0.0.1:${String(tree.port)}`,
          cwd: base,
          credential: 'frank-pw-agent-release-7d2a',
        })
      ).status,
    ).toBe(0)
  return clientsOf(tree.port, home)
}

async function publishReviewer(c: ReturnType<typeof clientsOf>) {
  const bytes = new TextEncoder().encode(AGENT_MD)
  const operation = 'publish-reviewer'
  const begun = await c.assets['begin-asset-upload']({
    tenant: c.tenant,
    operation,
    category: 'AgentDefinition',
    name: 'reviewer',
    manifest: [{ path: 'AGENT.md', bytes: bytes.length }],
  })
  if (begun.outcome !== 'succeeded') throw new Error(`begin: ${JSON.stringify(begun)}`)
  const sent = await c.assets['append-asset-upload']({
    tenant: c.tenant,
    upload: operation,
    path: 'AGENT.md',
    offset: 0,
    bytes,
  })
  if (sent.outcome !== 'succeeded') throw new Error(`append: ${JSON.stringify(sent)}`)
  const committed = await c.assets['commit-asset-upload']({ tenant: c.tenant, upload: operation })
  if (committed.outcome !== 'succeeded') throw new Error(`commit: ${JSON.stringify(committed)}`)
}

describe('agent/v1 on the release tree (C15)', () => {
  it(
    'the release definition answers official, one the tenant holds answers held, and another tenant sees neither as its own',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const me = clientsOf(tree.port, tree.home)
        const read = (c: typeof me, name: string, tenant = c.tenant) =>
          c.agent['read-agent-definition']({ tenant, name })

        const coding = await read(me, 'coding')
        if (coding.outcome !== 'succeeded') throw new Error(JSON.stringify(coding))
        expect(coding.body.source).toBe('official')
        expect(coding.body.adoption.name).not.toBe('')
        expect(Object.keys(coding.body.runtime).sort()).toEqual(
          expect.arrayContaining([
            'entryContract',
            'execution',
            'extensions',
            'modes',
            'requiredIdentities',
          ]),
        )
        expect('residentReferences' in coding.body.runtime).toBe(false)
        expect(await read(me, 'coding')).toEqual(coding)

        expect(await read(me, 'reviewer')).toEqual({ outcome: 'not-found', body: {} })
        await publishReviewer(me)
        const held = await read(me, 'reviewer')
        if (held.outcome !== 'succeeded') throw new Error(JSON.stringify(held))
        expect(held.body.source).toBe('held')
        expect(held.body.adoption.owner).toBe('@omne-harness/assets')

        const other = await stranger(tree)
        expect(await read(other, 'reviewer')).toEqual({ outcome: 'not-found', body: {} })
        expect((await read(other, 'coding')).outcome).toBe('succeeded')
        expect(await read(other, 'reviewer', me.tenant)).toEqual({ outcome: 'denied' })
      })
      expect(exitCode).toBe(0)
    },
  )
})
