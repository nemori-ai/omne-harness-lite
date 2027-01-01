import {
  governedOperations,
  type IdentityOperationHandlers,
  type IdentityServices,
} from './operations.ts'
import { outsideAccounts } from './outside-accounts.ts'

export const createIdentityOperations = (
  services: IdentityServices,
): IdentityOperationHandlers => ({
  ...governedOperations(services),
  ...outsideAccounts(services.outside),
})
