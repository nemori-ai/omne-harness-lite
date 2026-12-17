import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { createMcpAuthorization, type McpAuthorization } from '@omne-harness/mcp-authorization'
import type {
  AuthorizationRecords,
  CallbackReceiver,
  GrantConnector,
} from '@omne-harness/mcp-contract/provider'
import {
  CallbackReceiverService,
  GrantConnectorService,
  mcpAuthorizationRecordsKey,
} from '@omne-harness/mcp-cordis-contract/cordis'
import { createOAuthFetch } from '@omne-harness/mcp-host-local'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { ABSENT, localityKey, type BodyHandle, type Locality } from '../../locality/index.ts'
import { mayLeave, outboundGateOf } from '../../outbound-gate.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { createCallbackReceiver } from './callback-receiver.ts'
import { configuredSecretOf, sharedClientsOf } from './plugin-clients.ts'
import { createGrantSecrets } from './grant-secrets.ts'

export type McpOAuthConfig = Readonly<{
  callbackPort: number
  pendingMs: number
  refreshLeadMs: number
  requestMs: number
}>

const away = () => Promise.resolve(fail('unavailable' as const))

// The records are read at each call: while the storage row is away the answer is unavailable.
function recordsOf(ctx: Context): AuthorizationRecords {
  const port = () => ctx.get(mcpAuthorizationRecordsKey, false)
  return {
    begin: pending => port()?.begin(pending) ?? away(),
    take: (tenant, state) => port()?.take(tenant, state) ?? away(),
    void: key => port()?.void(key) ?? away(),
    read: key => port()?.read(key) ?? away(),
    write: (key, facts, expected) => port()?.write(key, facts, expected) ?? away(),
    remove: key => port()?.remove(key) ?? away(),
    registration: (tenant, issuer) => port()?.registration(tenant, issuer) ?? away(),
    register: (tenant, issuer, registration) =>
      port()?.register(tenant, issuer, registration) ?? away(),
  }
}

async function tenantsOf(ctx: Context): Promise<Outcome<readonly TenantId[], 'unavailable'>> {
  const directory = ctx.get(tenantDomainsKey, false) as TenantDomains<unknown> | undefined
  const listed = await directory
    ?.enumerate({ principal: ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY) })
    .catch(() => undefined)
  if (listed?.kind !== 'ready') return fail('unavailable')
  return succeed(
    listed.entries.flatMap(entry => {
      const tenant = tenantCodec.parse(entry.tenant)
      return tenant.ok ? [tenant.value] : []
    }),
  )
}

class Connector extends GrantConnectorService {
  readonly begin: GrantConnector['begin']
  readonly disconnect: GrantConnector['disconnect']
  readonly standing: GrantConnector['standing']
  constructor(
    ctx: Context,
    grants: McpAuthorization,
    secretOf: ReturnType<typeof configuredSecretOf>,
  ) {
    super(ctx)
    this.begin = async input => {
      if (input.configured === undefined) {
        const shared = await sharedClientsOf(ctx, input.key)
        if ('failure' in shared) return fail('unavailable')
        return grants.begin(shared.ok.length === 0 ? input : { ...input, sharedClients: shared.ok })
      }
      const secret = await secretOf(input.key, input.configured.clientId)
      if ('failure' in secret) return fail('unavailable')
      const configured =
        secret.ok === 'absent' ? input.configured : { ...input.configured, secret: secret.ok }
      return grants.begin({ ...input, configured })
    }
    this.disconnect = key => grants.disconnect(key)
    this.standing = key => grants.standing(key)
  }
}

class Receiver extends CallbackReceiverService {
  readonly open: CallbackReceiver['open']
  readonly address: () => string | undefined
  constructor(ctx: Context, receiver: CallbackReceiver, opened: () => Opening | undefined) {
    super(ctx)
    this.open = async until => {
      const at = opened()
      if (at === undefined || (await at.locality.ownsSystem())) return receiver.open(until)
      const asked = await at.body.ask({ until })
      if (asked.kind === 'answered') return asked.answer
      return asked.kind === 'absent' ? receiver.open(until) : fail('unavailable')
    }
    this.address = () => receiver.address?.()
  }
}

type Opened = Awaited<ReturnType<CallbackReceiver['open']>>
type Opening = Readonly<{
  locality: Locality
  body: BodyHandle<Readonly<{ until: number }>, Opened>
}>
export const MCP_CALLBACK_TOPIC = 'mcp.oauth.callback'

/** The callback port is one on the machine: the holder of the system unit listens on it for connections begun in
 *  any process, and keeps listening while one begun elsewhere may still come back. */
function openedAtSystem(ctx: Context, receiver: CallbackReceiver, elsewhere: { until: number }) {
  const held: { opening: Opening | undefined } = { opening: undefined }
  ctx.inject([localityKey], child => {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Readonly<{ until: number }>, Opened>(
        MCP_CALLBACK_TOPIC,
        () => ({ kind: 'system' }),
        {
          async answer({ until }) {
            if (!(await locality.ownsSystem())) return ABSENT
            elsewhere.until = Math.max(elsewhere.until, until)
            return receiver.open(until)
          },
          read: answer => answer as Opened,
          drop: () => undefined,
        },
      )
      held.opening = { locality, body }
      return () => {
        if (held.opening?.body === body) held.opening = undefined
        body.withdraw()
      }
    }, 'mcp.oauth.callback')
  })
  return () => held.opening
}

/** The OAuth grants of the release: the grants themselves, their connector for the core, and the loopback receiver. */
export function mountMcpOAuth(ctx: Context, config: McpOAuthConfig): McpAuthorization {
  const configuredSecret = configuredSecretOf(ctx)
  const grants = createMcpAuthorization({
    records: recordsOf(ctx),
    secrets: createGrantSecrets(() => ctx.get(settingsSecretCustodyKey, false)),
    fetch: createOAuthFetch(),
    now: () =>
      /* wall-clock: clock-source -- the clock of the grants: token expiry and how long a connection waits. */ Date.now(),
    random: bytes => randomBytes(bytes),
    pendingMs: config.pendingMs,
    refreshLeadMs: config.refreshLeadMs,
    requestMs: config.requestMs,
    configuredSecret,
    tenants: () => tenantsOf(ctx),
  })
  const pass = outboundGateOf(ctx)
  const elsewhere = { until: 0 }
  const now = () =>
    /* wall-clock: clock-source -- the clock of the receiver: when it may close. */ Date.now()
  const receiver = createCallbackReceiver({
    port: config.callbackPort,
    now,
    awaiting: () => grants.awaiting() || elsewhere.until > now(),
    answer: async query => {
      const outcome = await grants.callback(query, AbortSignal.timeout(config.requestMs))
      if (outcome !== 'connected' || (await mayLeave(pass))) return outcome
      return 'unknown'
    },
  })
  ctx.effect(() => () => receiver.close(), 'mcp.oauth.receiver')
  new Connector(ctx, grants, configuredSecret)
  new Receiver(ctx, receiver, openedAtSystem(ctx, receiver, elsewhere))
  return grants
}
