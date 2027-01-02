import { outsideAccountsKey, principalIssuerKey } from '@omne-harness/identity/cordis'
import { imPlugin, type ImHost } from '@omne-harness/im-plugin/cordis'
import {
  storageKey,
  storageSyncKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { localityKey } from '../locality/index.ts'
import { outboundGateOf } from '../outbound-gate.ts'
import { definitionMappingsKey } from '../rows/agent-adoptions/definition-mappings.ts'
import { managementOf } from '../rows/plugin-host/stock-service.ts'
import { settingsSecretCustodyKey } from '../rows/secret-custody/index.ts'
import { memberActingOfCall } from '../rows/server-entry/identity.ts'
import { tenantAssetsKey } from '../rows/tenant-assets/service.ts'
import { pluginHost } from './host.ts'
import { imAccountsOf } from './im-accounts.ts'
import { bindingsOf } from './im-bindings.ts'
import { cardsOf, waitsForRelease } from './im-cards.ts'
import { copiesOf } from './im-copies.ts'
import { servicesOf } from './im-services.ts'
import { placeShown } from './im-shown.ts'
import { opening } from './opening.ts'

const {
  clock,
  elsewhere,
  storage,
  system,
  tell,
  work,
  referenceOf,
  callerOf,
  holdCall,
  settingBasis,
} = pluginHost('im')

/** What the IM asks of the application, answered by what the rows of the release provide. */
export const imHost: ImHost = {
  ...opening,
  waitsForRelease,
  placeShown,
  clock,
  elsewhere,
  storage,
  system,
  tell,
  work,
  referenceOf,
  callerOf,
  holdCall,
  settingBasis,
  defaultAgent: ctx => ctx.get(definitionMappingsKey, false)?.defaultDefinition,
  needs: [
    localityKey,
    storageKey,
    storageSyncKey,
    tenantDomainLookupKey,
    tenantDomainsKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    principalIssuerKey,
    outsideAccountsKey,
    definitionMappingsKey,
    officialPrincipalsKey,
    tenantAssetsKey,
    settingsSecretCustodyKey,
  ],
  copies: copiesOf,
  accounts: imAccountsOf,
  assets: managementOf,
  services: servicesOf,
  bindings: bindingsOf,
  cards: cardsOf,
  beforeOutbound: ctx => outboundGateOf(ctx),
  actForMember: ctx => memberActingOfCall(ctx),
}

export const im = imPlugin(imHost)
