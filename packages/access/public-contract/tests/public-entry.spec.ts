import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/public-contract')

it('exports the identity text codecs, the common contract, the user message and access/v1', () => {
  const root = rootEntry
  expect(Object.keys(root).sort()).toEqual([
    'LEAF_ALLOWS',
    'OUTCOMES',
    'REJECTION_BODY',
    'REJECTION_RULE',
    'accessProtocol',
    'allowsOf',
    'defineProtocol',
    'encodeAccountIdText',
    'encodeLoginStateIdText',
    'encodeOrganizationIdText',
    'encodeTenantText',
    'guestContract',
    'guestContractData',
    'guestContractOfTree',
    'isAddressName',
    'livesAt',
    'pathText',
    'projectRule',
    'readAccountIdText',
    'readLoginStateIdText',
    'readOrganizationIdText',
    'readTenantText',
    'rejectionText',
    'revisionOf',
    'ruleCodec',
    'shapeOfRule',
    'withheld',
  ])
})
