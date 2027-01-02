import { expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import type {
  CredentialBinding,
  ConnectionTarget,
  EndpointHolding,
} from '@omne-harness/mcp-contract'
import type { HttpCredentialHandle } from '@omne-harness/mcp-contract/provider'
import { mcpCredentialUseConformance, runConformanceCase } from '@omne-harness/mcp-contract/testing'
import { parseSecretText, type SecretBindingKey } from '@omne-harness/settings'
import {
  credentialBinding,
  credentialKey,
  createCredentialUse,
} from '../../../src/rows/mcp/credential.ts'

function tenantOf(last: string): TenantId {
  const organization = organizationCodec.parse(`org_0123456789abcdefghjkmnpqr${last}`)
  const account = accountCodec.parse(`acc_0123456789abcdefghjkmnpqr${last}`)
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return tenant(organization.value, account.value)
}

const home = tenantOf('s')
const away = tenantOf('t')
const SECRET = 'sk-test-credential-value'
const holding = 'held-docs' as EndpointHolding
const bound = (name: string, of: string = holding) => {
  const binding = credentialBinding(of, name)
  if (binding === undefined) throw new TypeError('no binding')
  return binding
}

function custodyOf(answers: ReadonlyMap<string, 'missing' | 'denied' | 'unavailable' | string>) {
  return {
    use(key: SecretBindingKey) {
      const answer = answers.get(JSON.stringify(key)) ?? 'missing'
      if (answer === 'missing' || answer === 'denied' || answer === 'unavailable') return answer
      const secret = parseSecretText(answer)
      if (!secret.ok) throw new TypeError('bad secret sample')
      return { kind: 'secret', value: secret.value } as const
    },
  }
}

it('the credential port of the release passes the conformance suite of the contract', async () => {
  const answers = new Map<string, string>([
    [JSON.stringify(credentialKey(home, { name: 'docs', holding })), SECRET],
    [JSON.stringify(credentialKey(home, { name: 'refused', holding })), 'denied'],
    [JSON.stringify(credentialKey(home, { name: 'locked', holding })), 'unavailable'],
  ])
  const port = createCredentialUse(() => custodyOf(answers))
  const fixture = {
    port,
    access: { principal: null, tenant: home },
    holding,
    binding: bound('docs'),
    secret: SECRET,
    target: 'https://peer.example/mcp' as ConnectionTarget,
    missing: bound('absent'),
    otherTenant: { principal: null, tenant: away },
    otherHolding: 'held-other' as EndpointHolding,
    rejected: bound('refused'),
    unreadable: bound('locked'),
  }
  const verdicts: Record<string, string> = {}
  for (const conformance of mcpCredentialUseConformance<null>()) {
    const verdict = await runConformanceCase(conformance, fixture)
    verdicts[conformance.clause] = verdict.kind === 'passed' ? 'passed' : JSON.stringify(verdict)
  }
  expect(verdicts).toEqual({
    CU1: 'passed',
    CU2: 'passed',
    CU3: 'passed',
    CU4: 'passed',
    CU5: 'passed',
    CU6: 'passed',
    CU7: 'passed',
    CU8: 'passed',
  })
})

it('answers unknown while the custody is away, and a binding it cannot read is missing', async () => {
  const away = createCredentialUse(() => undefined)
  const purpose = {
    kind: 'http-authorization',
    target: 'https://peer.example/mcp' as ConnectionTarget,
  } as const
  const access = { principal: null, tenant: home }
  expect(await away.acquire(access, holding, purpose, bound('docs'))).toEqual({
    failure: 'unknown',
  })
  const port = createCredentialUse(() => custodyOf(new Map()))
  const strange = 'not a binding' as CredentialBinding
  expect(await port.acquire(access, holding, purpose, strange)).toEqual({ failure: 'missing' })
})

it('C205 an OAuth binding goes to the grant of its own holding and endpoint, for the target of the request; a static one never does', async () => {
  const asked: unknown[] = []
  const handle: HttpCredentialHandle = {
    purpose: 'http-authorization',
    authorize: async () => ({ ok: true }),
    reportRejection: async () => undefined,
    release: async () => undefined,
  }
  const port = createCredentialUse(
    () =>
      custodyOf(
        new Map([[JSON.stringify(credentialKey(home, { name: 'docs', holding })), SECRET]]),
      ),
    async (key, target) => (asked.push({ key, target }), { ok: handle }),
  )
  const purpose = {
    kind: 'http-authorization',
    target: 'https://peer.example/mcp' as ConnectionTarget,
  } as const
  const access = { principal: null, tenant: home }
  const oauth = credentialBinding(holding, 'desk', 'oauth')
  if (oauth === undefined) throw new TypeError('no binding')
  expect(await port.acquire(access, holding, purpose, oauth)).toEqual({ ok: handle })
  expect(asked).toEqual([
    { key: { tenant: home, holding, endpoint: 'desk' }, target: 'https://peer.example/mcp' },
  ])
  expect(await port.acquire(access, 'held-other' as EndpointHolding, purpose, oauth)).toEqual({
    failure: 'missing',
  })
  expect(await port.acquire(access, holding, purpose, bound('docs'))).toMatchObject({
    ok: { purpose: 'http-authorization' },
  })
  expect(asked).toHaveLength(1)
  const forged = JSON.stringify([holding, 'desk', 'other']) as CredentialBinding
  expect(await port.acquire(access, holding, purpose, forged)).toEqual({ failure: 'missing' })
  const without = createCredentialUse(() => custodyOf(new Map()))
  expect(await without.acquire(access, holding, purpose, oauth)).toEqual({ failure: 'missing' })
  const throwing = createCredentialUse(
    () => custodyOf(new Map()),
    async () => {
      throw new Error('away')
    },
  )
  expect(await throwing.acquire(access, holding, purpose, oauth)).toEqual({ failure: 'unknown' })
})
