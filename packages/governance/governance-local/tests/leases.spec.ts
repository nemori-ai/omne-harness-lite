import { expect, it } from 'vitest'
import { leasesOf } from '../src/leases.ts'
import { requestSchema, storedRequestSchema } from '../src/operation-schema.ts'
import { captureCommand } from '../src/registrar-execution.ts'
import { binding, bundle, command, scope } from './operation-world.ts'

const declared = (definitionId: string, version: string) => ({
  ...structuredClone(bundle),
  reference: { ...bundle.reference, definitionId, version },
})
const contribution = (declarations: readonly unknown[]) => {
  const input = command('one')
  return { ...input.request, command: { ...input.request.command, declarations } }
}
const leaseRef = (registrationId: string) => ({
  scope,
  contributorId: 'example',
  generation: 'generation-1',
  registrationId,
})

// The identifiers are sha256 of RFC 8785 text, worked out apart from this code: they must not move.
it('derives one lease for each declaration from the operation and the complete identity of the declaration, in their order', () => {
  const declarations = [declared('bundle', '1'), declared('bundle', '2'), declared('other', '1')]
  const request = requestSchema.parse(contribution(declarations))
  if (request.owner !== 'contribute') throw new Error('fixture request')
  const { ref } = binding(command('one'))
  expect(leasesOf(ref, request.command)).toEqual([
    {
      declaration: declarations[0],
      contribution: leaseRef(
        'lease/d617b2f8fe30ac78401adb6ceaa8e4b5222d7169473fe96031ce0a667ad88b36',
      ),
    },
    {
      declaration: declarations[1],
      contribution: leaseRef(
        'lease/4074ace65f2a7ea6299a909076cfb805338f150b6cd3dbffc21bd39034ea937f',
      ),
    },
    {
      declaration: declarations[2],
      contribution: leaseRef(
        'lease/d956a7fad1b2fd84270c12396f6d6c6810594b2748c3e7b08f21270d1ebc5ee0',
      ),
    },
  ])
})

it('does not let the digest or the body of a declaration move its lease', () => {
  const { ref } = binding(command('one'))
  const lease = (declaration: unknown) => {
    const request = requestSchema.parse(contribution([declaration]))
    if (request.owner !== 'contribute') throw new Error('fixture request')
    return leasesOf(ref, request.command).map(each => each.contribution.registrationId)
  }
  const first = declared('bundle', '1')
  const republished = { ...first, reference: { ...first.reference, digest: 'b'.repeat(64) } }
  expect(lease(republished)).toEqual(lease(first))
})

it('reads the single declaration an earlier build stored, with the lease that build gave it, and takes no new command of that shape', () => {
  const { declarations: _, ...rest } = contribution([]).command
  const stored = { owner: 'contribute', command: { ...rest, declaration: declared('bundle', '1') } }
  expect(requestSchema.safeParse(stored).success).toBe(false)
  const request = storedRequestSchema.parse(stored)
  if (request.owner !== 'contribute') throw new Error('fixture request')
  expect(leasesOf(binding(command('one')).ref, request.command)).toEqual([
    {
      declaration: declared('bundle', '1'),
      contribution: leaseRef(
        'lease/c7e6e716536b0164b8008a7a05bcbc24cbd167ca2aadd16d07782d4714d9780c',
      ),
    },
  ])
  expect(
    storedRequestSchema.safeParse({
      owner: 'contribute',
      command: { ...stored.command, declarations: [declared('bundle', '1')] },
    }).success,
  ).toBe(false)
})

it('names the declarations, not the command, when their count or their identities are what is wrong', () => {
  const twice = [declared('bundle', '1'), declared('bundle', '1')]
  expect(captureCommand(contribution(twice) as never)).toEqual({
    kind: 'invalid-input',
    field: 'declarations',
    reason: 'identity-repeated',
  })
  expect(captureCommand(contribution([]) as never)).toEqual({
    kind: 'invalid-input',
    field: 'declarations',
    reason: 'count',
  })
  const many = Array.from({ length: 129 }, (_, at) => declared('bundle', String(at)))
  expect(captureCommand(contribution(many) as never)).toEqual({
    kind: 'invalid-input',
    field: 'declarations',
    reason: 'count',
  })
  expect(captureCommand(contribution([...many, many[0]]) as never)).toEqual({
    kind: 'invalid-input',
    field: 'declarations',
    reason: 'count',
  })
  expect(
    captureCommand({ ...contribution([declared('bundle', '1')]), extra: true } as never),
  ).toEqual({
    kind: 'invalid-input',
    field: 'command',
    reason: 'shape',
  })
  expect(captureCommand(contribution([declared('bundle', '1')]) as never)).toMatchObject({
    kind: 'captured',
  })
})
