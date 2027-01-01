import { HANDLERS, isRecord, isText, type OutsideQuery, type OutsideOutput } from './schema.ts'
import { accountOf, boundOf, holderOf } from './outside-accounts.ts'
import { actingCaller, handler } from './support.ts'

const FIELDS: Readonly<Record<OutsideQuery['query'], readonly string[]>> = {
  'holder-of': ['platform', 'outside'],
  'account-of-tenant': ['tenantText', 'platform'],
  bound: ['login', 'nowKey', 'actingTenant', 'actingOrganization', 'actingAccount'],
}

function parse(raw: unknown): OutsideQuery | undefined {
  if (!isRecord(raw) || !isText(raw['query']) || !Object.hasOwn(FIELDS, raw['query']))
    return undefined
  const fields = FIELDS[raw['query'] as OutsideQuery['query']]
  return fields.every(field => isText(raw[field])) ? (raw as unknown as OutsideQuery) : undefined
}

/** The one read of what is bound. No path that gives or recognizes a login names this handler. */
export default handler<OutsideQuery, OutsideOutput>(HANDLERS.outside, parse, (input, port) => {
  switch (input.query) {
    case 'holder-of':
      return { outcome: 'read', found: holderOf(port, input.platform, input.outside) ?? null }
    case 'account-of-tenant':
      return { outcome: 'read', found: accountOf(port, input.tenantText, input.platform) ?? null }
    case 'bound': {
      const who = actingCaller(port, input)
      return who.kind === 'caller'
        ? { outcome: 'read', accounts: boundOf(port, who.selection) }
        : { outcome: who.outcome }
    }
  }
})
