import { expect, it } from 'vitest'

it('exports the identity text codecs, the common contract, the user message and access/v1', async () => {
  const root = await import('@omne-harness/public-contract')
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
