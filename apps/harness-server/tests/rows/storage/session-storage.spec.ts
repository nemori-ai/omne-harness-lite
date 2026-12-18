import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { MODEL_PARTICIPANT } from '@omne-harness/model-storage-sql'
import { TOOL_PARTICIPANT } from '@omne-harness/tool-storage-sql'
import type { SessionTransactionPort } from '@omne-harness/session-contract'
import { mutationAccessRequest } from '@omne-harness/session-contract'
import {
  sessionDelegatedTransactionsKey,
  sessionPrincipalBindingsKey,
  sessionTransactionsKey,
  type SessionDelegatedTransactionsService,
  type SessionPrincipalBindingsService,
} from '@omne-harness/session-cordis-contract/cordis'
import { evidence, operationId, sessionId } from '@omne-harness/session-contract/testing'
import type { TenantDomainLookup, TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainLookupKey, tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { runTenantDomainLookupConformance } from '@omne-harness/sql-contract/testing'
import { cursorSigning } from '../../../src/entry/cursor-signing.ts'
import { storageHost } from '../../../src/entry/storage-host.ts'
import {
  COMBINATION_VERSION,
  agentJournalCombination,
} from '../../../src/rows/agent-journal/config.ts'
import { storageCatalog } from '../../../src/rows/storage/catalog.ts'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  SLOT_DOMAIN_PARTICIPANTS,
  TENANT_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from '../../../src/rows/session-storage/composite.ts'
import {
  DIRECTORY_FILE_FORMAT,
  deriveTransactionDomain,
} from '../../../src/rows/session-storage/directory.ts'
import {
  TENANT_A,
  TENANT_B,
  access,
  createCommand,
  createGuards,
  loadStorageTree,
  textOf,
  type LoadedTree,
} from './fixtures/tree.ts'

type Workspace = Readonly<{ stateRoot: string; storageRoot: string; directoryFile: string }>

const live: LoadedTree[] = []
const workspaces: string[] = []

function workspace(): Workspace {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'app1-session-storage-')))
  workspaces.push(base)
  return {
    stateRoot: base,
    storageRoot: join(base, 'storage'),
    directoryFile: join(base, 'storage', 'tenant-domains.json'),
  }
}

async function load(ws: Workspace, extra: Partial<Parameters<typeof loadStorageTree>[0]> = {}) {
  const tree = await loadStorageTree({ ...ws, ...extra })
  live.push(tree)
  return tree
}

afterEach(async () => {
  while (live.length > 0) await live.pop()!.dispose()
  while (workspaces.length > 0) rmSync(workspaces.pop()!, { recursive: true, force: true })
})

const transactions = (tree: LoadedTree) =>
  tree.service<SessionTransactionPort<string>>(sessionTransactionsKey)
const lookup = (tree: LoadedTree) => tree.trusted<TenantDomainLookup>(tenantDomainLookupKey)

function started(tree: LoadedTree): void {
  if (tree.result.kind !== 'started')
    throw new Error(`tree not started: ${JSON.stringify(tree.result)}`)
  for (const id of ['storage', 'authorization', 'session-storage'])
    expect(tree.state(id), id).toMatchObject({ state: 'ACTIVE' })
}

describe('tenant registration (acceptance 1)', () => {
  test('before the first create the tenant is unregistered; the create registers it in its own domain; the lookup then answers ready', async () => {
    const tree = await load(workspace())
    started(tree)
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'unregistered',
    })
    const command = createCommand(TENANT_A, 's1')
    const created = await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect('ok' in created, JSON.stringify(created)).toBe(true)
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'ready',
      domain: {
        scope: { kind: 'tenant', tenant: textOf(TENANT_A) },
        transactionDomain: deriveTransactionDomain(textOf(TENANT_A)),
      },
    })
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_B) })).toEqual({
      kind: 'unregistered',
    })
    const work = await transactions(tree).readWork(access(TENANT_A, 's1'))
    expect('ok' in work, JSON.stringify(work)).toBe(true)
  })

  test('a read of an unregistered tenant answers unavailable and registers nothing', async () => {
    const tree = await load(workspace())
    started(tree)
    const work = await transactions(tree).readWork(access(TENANT_B, 's1'))
    expect(work).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_B) })).toEqual({
      kind: 'unregistered',
    })
  })

  test('a denied create registers nothing: the access check is asked before the directory resolves', async () => {
    const ws = workspace()
    const tree = await load(ws, {
      policy: request =>
        request.operation === 'create'
          ? { kind: 'denied' }
          : { kind: 'allowed', evidence: evidence('x') },
    })
    started(tree)
    const command = createCommand(TENANT_A, 's1')
    const created = await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect(created).toMatchObject({ failure: { kind: 'denied' } })
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'unregistered',
    })
    expect(JSON.parse(readFileSync(ws.directoryFile, 'utf8')).tenants).toEqual([])
  })

  test('a create whose access names another session than the command is denied before anything registers', async () => {
    const ws = workspace()
    const tree = await load(ws)
    started(tree)
    const command = createCommand(TENANT_A, 's2')
    const created = await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect(created).toMatchObject({ failure: { kind: 'denied' } })
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'unregistered',
    })
    expect(JSON.parse(readFileSync(ws.directoryFile, 'utf8')).tenants).toEqual([])
  })

  test('a failed write of the directory file answers unavailable without a path, and the tenant stays unregistered in the snapshot', async () => {
    const ws = workspace()
    const tree = await load(ws)
    started(tree)
    mkdirSync(`${ws.directoryFile}.${String(process.pid)}.tmp`, { recursive: true })
    const command = createCommand(TENANT_A, 's1')
    const created = await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect(created).toMatchObject({ failure: { kind: 'unavailable' } })
    const text = JSON.stringify(created)
    expect(text).not.toContain(ws.stateRoot)
    expect(text).not.toContain('tenant-domains')
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'unregistered',
    })
    expect(JSON.parse(readFileSync(ws.directoryFile, 'utf8')).tenants).toEqual([])
  })

  test('two tenants get two domains; the second create of a registered tenant does not re-register', async () => {
    const ws = workspace()
    const tree = await load(ws)
    started(tree)
    for (const [tenant, session] of [
      [TENANT_A, 'a1'],
      [TENANT_B, 'b1'],
      [TENANT_A, 'a2'],
    ] as const) {
      const command = createCommand(tenant, session)
      const created = await transactions(tree).commit({
        access: access(tenant, session),
        command,
        guards: createGuards(command),
      })
      expect('ok' in created, JSON.stringify(created)).toBe(true)
    }
    const a = await lookup(tree).lookup({ tenant: textOf(TENANT_A) })
    const b = await lookup(tree).lookup({ tenant: textOf(TENANT_B) })
    expect(a.kind).toBe('ready')
    expect(b.kind).toBe('ready')
    if (a.kind !== 'ready' || b.kind !== 'ready') return
    expect(a.domain.transactionDomain).not.toBe(b.domain.transactionDomain)
    const file = JSON.parse(readFileSync(ws.directoryFile, 'utf8')) as {
      format: string
      tenants: string[]
    }
    expect(file.format).toBe(DIRECTORY_FILE_FORMAT)
    expect(file.tenants).toEqual([textOf(TENANT_A), textOf(TENANT_B)])
  })

  test('the lookup passes the tenant-domain-lookup conformance suite over the published snapshot', async () => {
    const tree = await load(workspace())
    started(tree)
    const command = createCommand(TENANT_A, 's1')
    await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    const verdicts = await runTenantDomainLookupConformance(() => ({
      lookup: lookup(tree),
      registered: {
        tenant: textOf(TENANT_A),
        domain: {
          scope: { kind: 'tenant', tenant: textOf(TENANT_A) },
          transactionDomain: deriveTransactionDomain(textOf(TENANT_A)),
        },
      },
      unregistered: textOf(TENANT_B),
    }))
    expect(verdicts.failed).toEqual([])
    expect(verdicts.passed.length).toBeGreaterThan(0)
  })
})

describe('restart (acceptance 2, in-process)', () => {
  test('registers the current combination before writing an existing session after upgrade', async () => {
    const ws = workspace()
    const first = await load(ws, { combinationVersion: 'startup-upgrade/old' })
    started(first)
    const command = createCommand(TENANT_A, 'upgrade-session')
    const input = {
      access: access(TENANT_A, 'upgrade-session'),
      command,
      guards: createGuards(command),
    }
    const original = await transactions(first).commit(input)
    expect('ok' in original, JSON.stringify(original)).toBe(true)
    expect(await first.shutdown()).toMatchObject({ overall: 'settled' })
    await first.dispose()

    const second = await load(ws, { combinationVersion: 'startup-upgrade/current' })
    started(second)
    const archived = await transactions(second).commit({
      access: input.access,
      command: {
        kind: 'control',
        input: {
          tenant: TENANT_A,
          session: input.access.session,
          operation: operationId('upgrade-archive'),
          intent: { kind: 'archive' },
        },
      },
      guards: [],
    })
    expect(archived, JSON.stringify(archived)).toHaveProperty('ok')
    expect(JSON.parse(readFileSync(ws.directoryFile, 'utf8')).tenants).toEqual([textOf(TENANT_A)])
  })

  test('a second tree confirms the same combination and reads the tenant without creating another session', async () => {
    const ws = workspace()
    const first = await load(ws)
    started(first)
    const command = createCommand(TENANT_A, 's1')
    const created = await transactions(first).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect('ok' in created, JSON.stringify(created)).toBe(true)
    expect(await first.shutdown()).toMatchObject({ overall: 'settled' })

    const second = await load(ws)
    started(second)
    expect(await lookup(second).lookup({ tenant: textOf(TENANT_A) })).toMatchObject({
      kind: 'ready',
    })
    const work = await transactions(second).readWork(access(TENANT_A, 's1'))
    expect('ok' in work, JSON.stringify(work)).toBe(true)
    expect(second.check.controls.asked().map(r => r.operation)).toEqual(['readWork'])
  })

  test('a corrupt directory file fails the session-storage row instead of starting with an empty directory', async () => {
    const ws = workspace()
    mkdirSync(ws.storageRoot, { recursive: true })
    writeFileSync(ws.directoryFile, '{ not json')
    const tree = await load(ws)
    expect(tree.state('session-storage')).toMatchObject({ state: 'FAILED' })
    expect(tree.state('session-storage').error?.message).toContain('corrupt')
  })

  test('a directory written under another domain rule is refused', async () => {
    const ws = workspace()
    mkdirSync(ws.storageRoot, { recursive: true })
    writeFileSync(
      ws.directoryFile,
      JSON.stringify({ format: DIRECTORY_FILE_FORMAT, domainRule: 'other/1', tenants: [] }),
    )
    const tree = await load(ws)
    expect(tree.state('session-storage')).toMatchObject({ state: 'FAILED' })
    expect(tree.state('session-storage').error?.message).toContain('different rule')
  })

  test('a directory with a non-tenant entry is refused; a well-formed one publishes its tenants as ready', async () => {
    const ws = workspace()
    mkdirSync(ws.storageRoot, { recursive: true })
    writeFileSync(
      ws.directoryFile,
      JSON.stringify({
        format: DIRECTORY_FILE_FORMAT,
        domainRule: 'organization-account/1',
        tenants: ['nope'],
      }),
    )
    expect((await load(ws)).state('session-storage')).toMatchObject({ state: 'FAILED' })
    writeFileSync(
      ws.directoryFile,
      JSON.stringify({
        format: DIRECTORY_FILE_FORMAT,
        domainRule: 'organization-account/1',
        tenants: [textOf(TENANT_B)],
      }),
    )
    const tree = await load(ws)
    started(tree)
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_B) })).toEqual({
      kind: 'ready',
      domain: {
        scope: { kind: 'tenant', tenant: textOf(TENANT_B) },
        transactionDomain: deriveTransactionDomain(textOf(TENANT_B)),
      },
    })
    expect(await lookup(tree).lookup({ tenant: textOf(TENANT_A) })).toEqual({
      kind: 'unregistered',
    })
  })
})

describe('the composite declaration (acceptance 6)', () => {
  test('the shipped Journal and handoff configurations name the version only: the digest comes from the catalog', () => {
    const release = JSON.parse(
      readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
    )
    const { combinationVersion } = agentJournalCombination()
    for (const id of ['agent-journal', 'session-handoff']) {
      const row = release.rows.find((row: { id: string }) => row.id === id)
      expect(row?.config, id).toEqual({ combinationVersion })
    }
  })
  test('the registered participants are the named constant, and every one of them has material in the catalog', () => {
    const catalog = storageCatalog()
    const names = catalog.participants.map(item => item.participant)
    const every = [
      ...SESSION_DOMAIN_PARTICIPANTS,
      ...SLOT_DOMAIN_PARTICIPANTS,
      ...TENANT_DOMAIN_PARTICIPANTS,
    ]
    for (const participant of every) expect(names, participant).toContain(participant)
    for (const list of [
      SESSION_DOMAIN_PARTICIPANTS,
      SLOT_DOMAIN_PARTICIPANTS,
      TENANT_DOMAIN_PARTICIPANTS,
    ])
      expect([...list]).toEqual([...list].sort())
  })

  test('one participant belongs to one owner: the three owner lists share no participant', () => {
    const owners: Readonly<Record<string, readonly string[]>> = {
      session: SESSION_DOMAIN_PARTICIPANTS,
      slot: SLOT_DOMAIN_PARTICIPANTS,
      tenant: TENANT_DOMAIN_PARTICIPANTS,
    }
    for (const [owner, own] of Object.entries(owners)) {
      for (const [other, theirs] of Object.entries(owners)) {
        if (owner === other) continue
        expect(
          own.filter(name => theirs.includes(name)),
          `${owner} vs ${other}`,
        ).toEqual([])
      }
      expect(new Set(own).size, `${owner} lists a participant twice`).toBe(own.length)
    }
  })

  test('wave 2: the model participant and its migration are in the combination the row registers', () => {
    expect(SLOT_DOMAIN_PARTICIPANTS).toContain(MODEL_PARTICIPANT)
    const catalog = storageCatalog()
    expect(catalog.migrations.map(item => item.owner)).toContain(MODEL_PARTICIPANT)
    expect(COMBINATION_VERSION).toBe('session-composite/48')
  })

  test('the version and the manifest digests move together: a new digest of any of the three domains needs a new version', () => {
    const digestOf = (participants: readonly string[]) => {
      const manifest = compositeManifestDigest(storageCatalog(), participants)
      if (manifest.kind !== 'manifest') throw new Error(manifest.diagnostic)
      return manifest.digest
    }
    expect(agentJournalCombination().manifestDigest).toBe(digestOf(SESSION_DOMAIN_PARTICIPANTS))
    // A domain registered under one digest refuses the same version with another: the server does not start on it.
    expect(
      {
        combinationVersion: COMBINATION_VERSION,
        session: digestOf(SESSION_DOMAIN_PARTICIPANTS),
        slot: digestOf(SLOT_DOMAIN_PARTICIPANTS),
        tenant: digestOf(TENANT_DOMAIN_PARTICIPANTS),
      },
      'the participants of a domain changed: bump COMBINATION_VERSION and serve.distribution.json, then pin the new digests here',
    ).toEqual({
      combinationVersion: 'session-composite/48',
      session: '95970e6a1f75a206b7da5031002ab2da712478d5390663eb19e48f9eb477110b',
      slot: '1b344f87cce496126a8827d7af19567f03490143858955817e7d114c6694afa5',
      tenant: '3310752b034ad5f8fec85f02226a4cfd9f9517c40854fb953a8f78fb77c02baa',
    })
  })

  test('segment B: the tool participant and its migration are in the same combination', () => {
    expect(SLOT_DOMAIN_PARTICIPANTS).toContain(TOOL_PARTICIPANT)
    const catalog = storageCatalog()
    expect(catalog.migrations.map(item => item.owner)).toContain(TOOL_PARTICIPANT)
  })
})

describe('the delegated entry and the trusted reads', () => {
  test('a bound view serves the checked session only and refuses the system reads', async () => {
    const tree = await load(workspace())
    started(tree)
    const command = createCommand(TENANT_A, 's1')
    const delegated = tree.trusted<SessionDelegatedTransactionsService<string>>(
      sessionDelegatedTransactionsKey,
    )
    const checked = {
      request: mutationAccessRequest(access(TENANT_A, 's1'), command),
      evidence: evidence('bound/create'),
    }
    const view = delegated.bind(checked)
    const created = await view.commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect('ok' in created, JSON.stringify(created)).toBe(true)
    expect('ok' in (await view.readWork(access(TENANT_A, 's1')))).toBe(true)
    const other = createCommand(TENANT_A, 's1')
    expect(
      await view.commit({
        access: access(TENANT_A, 's1'),
        command: { ...other, input: { ...other.input, operation: operationId('create-again') } },
        guards: createGuards(other),
      }),
    ).toMatchObject({ failure: { kind: 'denied' } })
    expect(await view.readWork(access(TENANT_A, 's2'))).toMatchObject({
      failure: { kind: 'denied' },
    })
    expect(
      await view.pending({ principal: 'tester', tenant: TENANT_A, after: null, limit: 10 }),
    ).toMatchObject({ failure: { kind: 'denied' } })
    expect(tree.check.controls.asked()).toEqual([])
    const bound = delegated.bind({
      request: {
        access: { principal: 'tester', tenant: TENANT_A },
        operation: 'readWork',
        target: { kind: 'session', session: sessionId('s1') },
      },
      evidence: evidence('bound/read'),
    })
    expect('ok' in (await bound.readWork(access(TENANT_A, 's1')))).toBe(true)
  })

  test('a bound view refuses the two writes that ask no access on the port: commitEntries and commitLog', async () => {
    const tree = await load(workspace())
    started(tree)
    const command = createCommand(TENANT_A, 's1')
    const view = tree
      .trusted<SessionDelegatedTransactionsService<string>>(sessionDelegatedTransactionsKey)
      .bind({
        request: mutationAccessRequest(access(TENANT_A, 's1'), command),
        evidence: evidence('bound/create'),
      })
    const commitLog = view.commitLog
    if (commitLog === undefined) throw new Error('the view offers no commitLog')
    expect(await commitLog({} as never)).toEqual({
      failure: { kind: 'denied', action: 'commitLog' },
    })
    expect(await view.commitEntries({} as never)).toEqual({
      failure: { kind: 'denied', action: 'commitEntries' },
    })
    expect(tree.check.controls.asked()).toEqual([])
  })

  test('tenantDomains denies an unissued principal and sessionPrincipalBindings answers unavailable for a tenant the directory has not registered', async () => {
    const tree = await load(workspace())
    started(tree)
    const domains = tree.service<TenantDomains<string>>(tenantDomainsKey)
    expect(await domains.enumerate({ principal: 'anyone' })).toMatchObject({
      kind: 'denied',
    })
    const bindings = tree.trusted<SessionPrincipalBindingsService>(sessionPrincipalBindingsKey)
    expect(await bindings.read({ tenant: TENANT_A, session: sessionId('s1') })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

describe('the cursor signing reaches the reads through the real tree', () => {
  const forged = ['eyJ4IjoxfQ', 'c3RhdGUtcm9vdC8x', 'AAAA'].join('.')
  const pendingAfter = (tree: LoadedTree) =>
    transactions(tree).pending({ principal: 'tester', tenant: TENANT_A, after: forged, limit: 1 })

  async function withTenant(extra: Partial<Parameters<typeof loadStorageTree>[0]> = {}) {
    const tree = await load(workspace(), extra)
    started(tree)
    const command = createCommand(TENANT_A, 's1')
    const created = await transactions(tree).commit({
      access: access(TENANT_A, 's1'),
      command,
      guards: createGuards(command),
    })
    expect('ok' in created, JSON.stringify(created)).toBe(true)
    return tree
  }

  test('a forged cursor is judged by the real signing service: invalid, field cursor, reason signature', async () => {
    const tree = await withTenant()
    expect(await pendingAfter(tree)).toMatchObject({
      failure: { kind: 'invalid', field: 'cursor', reason: 'signature' },
    })
  })

  test('without the sessionCursorSigning entry object the same read answers unavailable, not invalid', async () => {
    const tree = await withTenant({ entryObjects: [storageHost] })
    expect(await pendingAfter(tree)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  test('with the entry object present the read does not answer unavailable (guards the late binding)', async () => {
    const tree = await withTenant({ entryObjects: [storageHost, cursorSigning] })
    expect(await pendingAfter(tree)).not.toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
