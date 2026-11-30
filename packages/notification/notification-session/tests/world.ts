import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import {
  instantSchema,
  sendIdentitySchema,
  type DeliveryUnit,
  type UnitBody,
  type UnitEntry,
} from '@omne-harness/notification-contract'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
export const LEGAL_TENANT = tenant(organization.value, account.value)
const encoded = tenantCodec.encode(LEGAL_TENANT)
if (!encoded.ok) throw new Error('the test tenant has no text')
export const TENANT = encoded.value
export const SESSION = 'a'.repeat(64)
export const AT = instantSchema.parse('2026-11-30T09:00:00.000Z')

export const entry = (eventId: string, change: Partial<UnitEntry> = {}): UnitEntry => ({
  identity: sendIdentitySchema.parse({ tenant: TENANT, source: 'demo.things', eventId }),
  source: 'demo.things' as UnitEntry['source'],
  type: 'changed' as UnitEntry['type'],
  title: `Title ${eventId}`,
  emitter: null,
  ...change,
})

export const single = (
  eventId: string,
  change: Partial<Extract<UnitBody, { kind: 'single' }>['entry']> = {},
): UnitBody => ({
  kind: 'single',
  entry: {
    ...entry(eventId),
    body: `Body ${eventId}`,
    locator: null,
    cause: { kind: 'type-default' },
    external: false,
    ...change,
  },
})

export const unit = (id: string, body: UnitBody, depth = 1): DeliveryUnit => ({
  id,
  destination: { recipient: { kind: 'agent', ref: SESSION }, id: 'default' },
  kind: body.kind === 'standing' ? 'standing' : body.kind === 'single' ? 'strong' : 'beat',
  members: [],
  body,
  formedAt: AT,
  depth,
})
