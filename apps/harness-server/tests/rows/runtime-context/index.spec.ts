// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  decodeScopeRef,
  type RuntimeContextOperations,
} from '@omne-harness/runtime-context-contract'
import {
  createTestAuthorityPorts,
  type TestAuthorityPorts,
} from '@omne-harness/runtime-context-contract/testing'
import {
  RuntimeContextTrustService,
  runtimeContextKey,
  runtimeContextTrustKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { Plugin } from '@deepseek-ai/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { PrincipalIssuer } from '@omne-harness/identity'
import type { RegistrationChange } from '@omne-harness/runtime-context-contract'
import { principalIssuer, principalVerifier } from '../../../src/entry/principals.ts'
import { runtimeContextTrust } from '../../../src/entry/runtime-context-trust.ts'
import { defineRow, rowDeclarationOf } from '../../../src/row.ts'
import { serveProfile } from '../../../src/profile.ts'
import { runtimeContextRow } from '../../../src/rows/runtime-context/index.ts'
import type { EntryObjectModule, RowId } from '../../../src/types.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../session-fixtures/tree.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

const tenantResult = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_00000000000000000000000000',
    account: 'acc_00000000000000000000000001',
  }),
)
if (!tenantResult.ok) throw new Error('fixture tenant does not parse')
const tenant = tenantResult.value

const scopeResult = decodeScopeRef({ ref: 'scope-1' })
if (!('ok' in scopeResult)) throw new Error('fixture scope does not decode')
const scope = scopeResult.ok

function trustObject(ports: TestAuthorityPorts<unknown>): EntryObjectModule {
  class Trust extends RuntimeContextTrustService<unknown> {
    readonly authority = ports.authority
    readonly bindings = ports.bindings
  }
  return {
    name: runtimeContextTrustKey,
    implementation: 'contract-double',
    install(installScope: Context) {
      new Trust(installScope)
    },
  }
}

const release: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of release.splice(0).reverse()) await close()
})

async function start(options: {
  trust: TestAuthorityPorts<unknown> | null
  config?: unknown
}): Promise<LoadedTree> {
  const base = makeBase()
  release.push(() => base.release())
  const tree = await loadTree({
    base,
    rows: [declared(runtimeContextRow, options.config ?? {})],
    entryObjects: options.trust === null ? [] : [trustObject(options.trust)],
    readinessTimeoutMs: options.trust === null ? 2000 : READINESS_TIMEOUT_MS,
  })
  release.push(() => tree.dispose())
  return tree
}

type Schema = { '~standard': { validate(value: unknown): { issues?: unknown } } }
function accepts(value: unknown): boolean {
  const config = runtimeContextRow.Config as Schema | undefined
  expect(config).toBeDefined()
  return config?.['~standard'].validate(value).issues === undefined
}

describe('the runtime-context row: declaration', () => {
  it('is the real row and equals the table row of the assembly page, with no shutdown phase', () => {
    const declaration = rowDeclarationOf(runtimeContextRow)
    expect(declaration).toEqual({
      row: 'runtime-context',
      implementation: 'real',
      swap: {
        way: 'restart',
        why: 'the data supply every row reads through: replacing it takes the whole tree again',
      },
      manifest: {
        provides: ['runtimeContext'],
        injects: ['runtimeContextTrust'],
        phase: null,
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
    })
    const table = serveProfile().stubManifests.get('runtime-context' as RowId)
    expect(declaration?.manifest).toEqual(table)
  })

  it('accepts the bounds and the diagnostics level of the page', () => {
    expect(accepts({})).toBe(true)
    expect(
      accepts({
        retention: 64,
        replayCapacity: 10000,
        supplyBoundMs: 30000,
        settleBoundMs: 1000,
        readCacheEntries: 256,
        diagnostics: 'warn',
      }),
    ).toBe(true)
    expect(accepts({ readCacheEntries: 0 })).toBe(true)
  })

  it('refuses an unknown field, a bound out of range and an unknown level', () => {
    expect(accepts({ retension: 64 })).toBe(false)
    expect(accepts({ readCacheEntries: -1 })).toBe(false)
    expect(accepts({ retention: 'many' })).toBe(false)
    expect(accepts({ diagnostics: 'loud' })).toBe(false)
  })
})

describe('the runtime-context row: on a test stand-in of `runtimeContextTrust`', () => {
  it('is ACTIVE and provides `runtimeContext`', { timeout: 60_000 }, async () => {
    const tree = await start({ trust: createTestAuthorityPorts<unknown>() })
    expect(tree.allActive).toBe(true)
    expect(tree.state('runtime-context')).toMatchObject({ state: 'ACTIVE', missing: [] })
    expect(tree.service(runtimeContextKey)).toBeDefined()
  })

  it(
    'without the trust stays PENDING and names `runtimeContextTrust`',
    { timeout: 60_000 },
    async () => {
      const tree = await start({ trust: null })
      expect(tree.state('runtime-context')).toMatchObject({
        state: 'PENDING',
        missing: ['runtimeContextTrust'],
      })
      expect(tree.service(runtimeContextKey)).toBeUndefined()
    },
  )

  it('asks the ports of the trust for every operation', { timeout: 60_000 }, async () => {
    const ports = createTestAuthorityPorts<unknown>()
    ports.bind(scope, tenant)
    const tree = await start({ trust: ports })
    const service = tree.service<RuntimeContextOperations<unknown>>(runtimeContextKey)!
    const begun = await service.beginReplay('holder', {
      scope,
      tenant,
      through: null,
      supersedes: null,
    })
    expect(begun.kind).toBe('replaying')
    expect(ports.calls.map(call => call.face)).toContain('holder')
  })

  it('does not answer for a holder the authority refuses', { timeout: 60_000 }, async () => {
    const ports = createTestAuthorityPorts<unknown>()
    ports.bind(scope, tenant)
    ports.script(call => (call.face === 'holder' ? { kind: 'refused' } : undefined))
    const tree = await start({ trust: ports })
    const service = tree.service<RuntimeContextOperations<unknown>>(runtimeContextKey)!
    const begun = await service.beginReplay('holder', {
      scope,
      tenant,
      through: null,
      supersedes: null,
    })
    expect(begun.kind).not.toBe('replaying')
  })

  it('fails the row on a configuration the plugin refuses', { timeout: 60_000 }, async () => {
    const tree = await start({
      trust: createTestAuthorityPorts<unknown>(),
      config: { retension: 64 },
    })
    expect(tree.state('runtime-context').state).toBe('FAILED')
    expect(tree.service(runtimeContextKey)).toBeUndefined()
  })
})

describe('the runtime-context row: on the real `runtimeContextTrust` entry object', () => {
  function probeRow(seen: unknown[]): Plugin.Object {
    const plugin: Plugin.Object = {
      name: 'probe-runtime-context',
      inject: [principalIssuerKey, runtimeContextKey],
      async apply(ctx: Context) {
        const issuer: PrincipalIssuer | undefined = ctx.get(principalIssuerKey)
        if (issuer === undefined) throw new Error('fixture: no principalIssuer')
        const actor = issuer.issueSystem({ component: 'session-ad03' })
        if ('failure' in actor) throw new Error('fixture: actor')
        const acting = issuer.issueActingForTenant({
          actor: actor.ok,
          tenant,
          work: { owner: 'session', work: 'ses_1' },
        })
        if ('failure' in acting) throw new Error('fixture: acting principal')
        const service: RuntimeContextOperations<unknown> | undefined = ctx.get(runtimeContextKey)
        if (service === undefined) throw new Error('fixture: no runtimeContext')
        const change: RegistrationChange = {
          kind: 'remove',
          scope,
          tenant,
          key: 'test.notes',
          basedOn: 1,
          creating: false,
        }
        seen.push(await service.prepareRegistration(acting.ok, change))
        seen.push(await service.prepareRegistration(actor.ok, change))
      },
    }
    return defineRow({
      row: 'probe',
      implementation: 'real',
      manifest: {
        provides: [],
        injects: [principalIssuerKey, runtimeContextKey],
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
      plugin,
    })
  }

  it(
    'is ACTIVE, and a targeted operation is unavailable (scope-binding) for a verified principal and refused for a system principal',
    { timeout: 60_000 },
    async () => {
      const base = makeBase()
      release.push(() => base.release())
      const seen: unknown[] = []
      const tree = await loadTree({
        base,
        rows: [declared(runtimeContextRow), declared(probeRow(seen))],
        entryObjects: [principalVerifier, principalIssuer, runtimeContextTrust],
        visibility: new Map([['probe' as RowId, [principalIssuerKey]]]),
      })
      release.push(() => tree.dispose())
      expect(tree.allActive).toBe(true)
      expect(tree.state('runtime-context')).toMatchObject({ state: 'ACTIVE', missing: [] })
      expect(seen).toEqual([
        { kind: 'unavailable', cause: 'scope-binding' },
        { kind: 'refused', reason: 'unauthorized' },
      ])
    },
  )
})
