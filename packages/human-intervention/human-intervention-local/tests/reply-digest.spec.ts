import { expect, it } from 'vitest'
import { hitlCommandBinding } from '@omne-harness/human-intervention-local'

const COMMAND = {
  protocol: 'hitl/1',
  operation: { tenantRef: 'tenant', actorRef: 'person', operationId: 'reply-1' },
  cardRef: { request: { tenantRef: 'tenant', requestId: 'request-1' }, cardId: 'card-1' },
  expectedRevision: '0',
  reply: { kind: 'selection', optionId: 'allow-once' },
} as unknown as Parameters<typeof hitlCommandBinding<'submitReply'>>[1]

// A reply that was sent before is recalled by this digest, so it may not move for one given in the application.
it('keeps the digest of a reply given in the application byte for byte', () => {
  expect(hitlCommandBinding('submitReply', COMMAND).inputDigest).toBe(
    'd2e0d4583355fb6513e8fff9903688dc0fd297b447acc9f2f3748328d5b6e179',
  )
})
