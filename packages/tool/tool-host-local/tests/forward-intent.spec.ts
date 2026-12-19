import { expect, it } from 'vitest'
import { forwardIntentOfCall } from '../src/invocation-forwarding.ts'

it('reads the target of a forwarded call whose arguments are beyond the default of the ledger', () => {
  const text = JSON.stringify({
    name: 'read_file',
    command: null,
    arguments: { value: 'x'.repeat(1_200_000) },
  })
  const intent = forwardIntentOfCall({
    definition: { kind: 'function', name: 'Tools' } as never,
    command: null,
    arguments: { original: text, effective: text, complete: true },
  })
  expect(intent).toMatchObject({ name: 'read_file', command: null })
})
