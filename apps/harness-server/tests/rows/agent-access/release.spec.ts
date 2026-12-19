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
    port: agentDefinitionsOf(
      {
        async named(asker, name) {
          asked.push({ asker, name })
          return lookup
        },
      },
      () => undefined,
    ),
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

describe('the definitions port over the catalog (AG-70)', () => {
  const never = { named: async () => ({ kind: 'unavailable', diagnostic: '' }) as DefinitionLookup }
  const CODING = { name: 'coding', type: 'master', summary: 'Writes code.' } as const
  const HELD = { name: 'reviewer', type: 'non-master', summary: 'Reviews.' } as const
  const BROKEN = { name: 'broken', reason: 'the definition broken is not used: no summary' }
  const none = async () => undefined
  const all = async () => [CODING, HELD]

  it('lists what the catalog says the tenant sees, asked without a turn, each with its name, type and summary only', async () => {
    const asked: unknown[][] = []
    const port = agentDefinitionsOf(never, () => ({
      async visibleTo(...input) {
        asked.push(input)
        return [{ ...CODING, references: [] } as never, HELD]
      },
      unusableTo: async () => [{ ...BROKEN, held: true } as never],
    }))
    expect(await port.visible(TENANT)).toEqual({
      kind: 'listed',
      definitions: [CODING, HELD],
      unusable: [BROKEN],
    })
    expect(asked).toEqual([[TENANT]])
  })

  it('lists a definition no session can be made with now among those it cannot use, with the reason the creation gives', async () => {
    const why = 'the resident tool Fax is not a tool of the trusted release'
    const asked: unknown[][] = []
    const port = agentDefinitionsOf(
      never,
      () => ({ visibleTo: all, unusableTo: async () => [{ ...BROKEN, held: true } as never] }),
      async (...input) => {
        asked.push(input)
        return new Map([['reviewer', why]])
      },
    )
    expect(await port.visible(TENANT)).toEqual({
      kind: 'listed',
      definitions: [CODING],
      unusable: [BROKEN, { name: 'reviewer', reason: why }],
    })
    expect(asked).toEqual([[TENANT]])
  })

  it.each([
    ['a catalog that cannot know', () => ({ visibleTo: none, unusableTo: async () => [] })],
    [
      'a catalog that cannot know which it cannot use',
      () => ({ visibleTo: all, unusableTo: none }),
    ],
    ['no catalog in the tree', () => undefined],
  ])('%s answers unavailable, never an empty list', async (_case, catalog) => {
    expect(await agentDefinitionsOf(never, catalog).visible(TENANT)).toEqual({
      kind: 'unavailable',
    })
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

async function publishReviewer(
  c: ReturnType<typeof clientsOf>,
  name = 'reviewer',
  text = AGENT_MD,
) {
  const bytes = new TextEncoder().encode(text)
  const operation = `publish-${name}`
  const begun = await c.assets['begin-asset-upload']({
    tenant: c.tenant,
    operation,
    category: 'AgentDefinition',
    name,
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
        const list = async (c: typeof me, tenant = c.tenant) => {
          const answer = await c.agent['list-agent-definitions']({ tenant })
          if (answer.outcome !== 'succeeded') return answer.outcome
          return Object.fromEntries(answer.body.definitions.map(one => [one.name, one]))
        }
        const before = await list(me)
        if (typeof before === 'string') throw new Error(before)
        expect(before['coding']).toEqual({
          name: 'coding',
          type: 'master',
          summary: expect.stringContaining('coding agent'),
        })
        expect(before['assistant']?.type).toBe('non-master')
        expect('reviewer' in before).toBe(false)
        await publishReviewer(me)
        const held = await read(me, 'reviewer')
        if (held.outcome !== 'succeeded') throw new Error(JSON.stringify(held))
        expect(held.body.source).toBe('held')
        expect(held.body.adoption.owner).toBe('@omne-harness/assets')

        // A person names a definition of the tenant's own for a main session, and the session is of it.
        expect(((await list(me)) as Record<string, unknown>)['reviewer']).toEqual({
          name: 'reviewer',
          type: 'non-master',
          summary: 'Reviews one file and reports what it found.',
        })
        const made = await tree.cli(['create-session', '--definition', 'reviewer'])
        expect(made.status, made.stderr).toBe(0)
        const session = String(
          (JSON.parse(made.stdout) as { body: { session: string } }).body.session,
        )
        const listed = await tree.cli(['list-sessions', '--definition', 'reviewer'])
        expect(listed.status, listed.stderr).toBe(0)
        expect(listed.stdout).toContain(session)

        const other = await stranger(tree)
        const theirs = await list(other)
        expect(typeof theirs === 'string' ? theirs : 'reviewer' in theirs).toBe(false)
        expect(await list(other, me.tenant)).toBe('denied')
        expect(await read(other, 'reviewer')).toEqual({ outcome: 'not-found', body: {} })
        expect((await read(other, 'coding')).outcome).toBe('succeeded')
        expect(await read(other, 'reviewer', me.tenant)).toEqual({ outcome: 'denied' })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a held definition whose resident tool nothing claims is listed as one the tenant cannot use, with the reason create-session answers it with',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const me = clientsOf(tree.port, tree.home)
        const faxer = AGENT_MD.replace('name: reviewer', 'name: faxer').replace(
          'summary:',
          'references:\n  - { category: tool, name: Fax, resident: true }\nsummary:',
        )
        await publishReviewer(me, 'faxer', faxer)
        const made = await tree.cli(['create-session', '--definition', 'faxer'])
        const refused = JSON.parse(made.stdout) as { outcome: string; body: { reason?: string } }
        expect(refused.outcome).toBe('invalid')
        const reason = refused.body.reason ?? ''
        expect(reason).toContain('the resident tool Fax is not')
        const answer = await me.agent['list-agent-definitions']({ tenant: me.tenant })
        if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
        expect(answer.body.definitions.map(one => one.name)).not.toContain('faxer')
        expect(answer.body.unusable).toContainEqual({ name: 'faxer', reason })
      })
      expect(exitCode).toBe(0)
    },
  )
})

describe('the loop of a session over agent/v1 on the release tree (C401, C402, C403)', () => {
  it(
    'reads the loop the next run would adopt, shows where the run stands frame by frame at rising revisions, then reads the standing it ended on; another tenant reads and observes nothing',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const me = clientsOf(tree.port, tree.home)
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const at = { tenant: me.tenant, session }
        const answers: string[] = []
        // The record of a run opens a moment after Session opened the run: until then the loop is not readable.
        const read = async () => {
          const answer = await me.agent['read-session-loop'](at)
          answers.push(answer.outcome === 'succeeded' ? answer.body.kind : answer.outcome)
          if (answer.outcome === 'succeeded') return answer.body
          if (answer.outcome === 'basis-unavailable') return null
          throw new Error(JSON.stringify(answer))
        }

        const before = await read()
        if (before?.kind !== 'idle') throw new Error(JSON.stringify(before))
        expect(before.next.pin).toMatchObject({ kind: 'named', name: 'default' })
        expect(before.next.graph).toMatchObject({ kind: 'object' })
        expect('last' in before).toBe(false)

        const other = await stranger(tree)
        const theirs = { tenant: other.tenant, session }
        expect(await other.agent['read-session-loop'](theirs)).toEqual({
          outcome: 'not-found',
          body: {},
        })
        expect(await other.agent['read-session-loop'](at)).toEqual({ outcome: 'denied' })
        for (const where of [theirs, at]) {
          const refused = other.agent.observe['observe-session-loop'](where, {
            signal: new AbortController().signal,
          })
          expect(await refused.next()).toEqual({
            done: true,
            value: { kind: 'refused', outcome: 'denied' },
          })
        }

        const watching = new AbortController()
        const giveUp = setTimeout(() => watching.abort(), 240_000)
        const frames = me.agent.observe['observe-session-loop'](at, { signal: watching.signal })
        const first = await frames.next()
        expect(first.value).toEqual({ kind: 'changed' })
        const sent = await tree.cli(['send-input', '--session', session, '--text', 'say hello'])
        expect(sent.status, sent.stderr).toBe(0)

        const stood: { execution: string; revision: string; node: string }[] = []
        let ended = await read()
        while (ended?.kind !== 'idle' || !('last' in ended)) {
          const next = await frames.next()
          if (next.done === true) throw new Error(`the observation ended: ${JSON.stringify(next)}`)
          const frame = next.value
          if (frame.kind === 'changed') ended = await read()
          else {
            const { execution, revision, standing } = frame
            stood.push({ execution, revision, node: standing.regions[0]!.node })
          }
        }
        clearTimeout(giveUp)
        watching.abort()

        expect(stood.length).toBeGreaterThan(0)
        expect(new Set(stood.map(frame => frame.execution)).size).toBe(1)
        const revisions = stood.map(frame => BigInt(frame.revision))
        expect(
          revisions.every((revision, index) => index === 0 || revision > revisions[index - 1]!),
        ).toBe(true)
        expect(stood.map(frame => frame.node)).toContain('model')
        expect(answers.filter(answer => answer === 'driven' || answer === 'undriven')).not.toEqual(
          [],
        )
        const { last, next } = ended
        expect(last?.execution).toBe(stood[0]!.execution)
        expect(next.pin).toEqual(before.next.pin)
        expect(last?.standing.exits).toContainEqual({
          node: 'take',
          exit: 'taken',
          to: 'model',
          times: 1,
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
