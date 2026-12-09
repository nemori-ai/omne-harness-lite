import { afterEach, expect, it } from 'vitest'
import type { GovernanceDefinitionBundle } from '@omne-harness/governance-contract'
import { selectionDigest } from '../src/adoption-plan.ts'
import { definitionKey, json } from '../src/encoding.ts'
import { bundle } from './operation-world.ts'
import { openRegistrarWorld } from './registrar-world.ts'
import { query } from './stored-rows.ts'

type World = Awaited<ReturnType<typeof openRegistrarWorld>>
const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})
async function setup(...published: GovernanceDefinitionBundle[]) {
  const w = await openRegistrarWorld()
  worlds.push(w)
  w.publish(...published)
  return w
}
/** A declaration with nothing to choose; `digest` stands for the body its publisher gave it. */
const plain = (definitionId: string, digest = 'a'): GovernanceDefinitionBundle => ({
  ...structuredClone(bundle),
  reference: { ...bundle.reference, definitionId, digest: digest.repeat(64) },
})
const leases = (w: World) =>
  query(
    w,
    'SELECT c.registration_id id, d.definition_id definition, c.state FROM gc_contribution c JOIN gc_definition d ON d.definition_key=c.definition_key ORDER BY d.definition_id',
  )
const copies = (w: World) =>
  query(w, 'SELECT definition_id id FROM gc_definition ORDER BY definition_id').map(row => row.id)
const revision = (w: World) => query(w, 'SELECT declaration_revision n FROM gc_scope')[0]?.n

it('registers a lease for each declaration of one contribution, in their order, as one original operation', async () => {
  const three = [plain('gamma'), plain('alpha'), plain('beta')]
  const w = await setup(...three)
  const { registrar, sql } = w.services()
  const registered = await registrar.contribute(w.context, w.command('three', three))
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  expect(registered.declarationRevision).toBe(1)
  expect(registered.contributions.map(each => each.state)).toEqual(['active', 'active', 'active'])
  const stored = new Map(leases(w).map(row => [row.id, row.definition]))
  expect(
    registered.contributions.map(each => stored.get(each.contribution.registrationId)),
  ).toEqual(['gamma', 'alpha', 'beta'])
  expect(stored.size).toBe(3)
  for (const { contribution } of registered.contributions)
    expect(contribution).toMatchObject({
      scope: w.scope,
      contributorId: 'feature',
      generation: 'generation-1',
    })
  expect(revision(w)).toBe(1)
  expect(query(w, 'SELECT command_owner owner, state FROM gc_operation')).toEqual([
    { owner: 'contribute', state: 'committed' },
  ])
  const [kept] = query(w, 'SELECT execution_json execution FROM gc_operation')
  const { authority } = JSON.parse(String(kept?.execution))
  expect(authority.protocol).toBe('governance-admission/2')
  expect(authority.declarations).toEqual(
    three.map(({ reference }) => ({ reference, digest: expect.stringMatching(/^[0-9a-f]{64}$/) })),
  )
  expect(new Set(authority.declarations.map((each: { digest: string }) => each.digest)).size).toBe(
    3,
  )
  expect(await sql.observe(w.binding('three', three))).toMatchObject({
    record: { state: 'committed', result: registered },
    standing: { kind: 'settled', outcome: 'committed' },
  })
})

it('keeps each lease of one contribution on its own: withdrawing one leaves the others to be adopted, and the repeat answers every original lease as it is now', async () => {
  const three = [plain('alpha'), plain('beta'), plain('gamma')]
  const w = await setup(...three)
  const { scope } = w
  const { registrar, sql } = w.services({
    current: input =>
      json({
        binding: input.binding,
        epoch: input.epoch,
        transactionDomain: w.activation.domain.transactionDomain,
        targets: [],
        enforcementBindings: [],
      }),
  })
  const registered = await registrar.contribute(w.context, w.command('three', three))
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const [alpha, beta, gamma] = registered.contributions.map(each => each.contribution)
  if (alpha === undefined || beta === undefined || gamma === undefined) throw new Error('fixture')
  expect(
    await registrar.withdraw(w.context, { operationId: 'drop-beta', contribution: beta }),
  ).toMatchObject({ kind: 'released', contribution: beta })
  expect(leases(w).map(row => [row.definition, row.state])).toEqual([
    ['alpha', 'active'],
    ['beta', 'released'],
    ['gamma', 'active'],
  ])
  expect(await registrar.contribute(w.context, w.command('three', three))).toEqual({
    kind: 'registered',
    declarationRevision: 1,
    contributions: [
      { contribution: alpha, state: 'active' },
      { contribution: beta, state: 'released' },
      { contribution: gamma, state: 'active' },
    ],
  })
  expect(await sql.observe(w.binding('three', three))).toMatchObject({
    record: { state: 'committed', result: registered },
  })
  const kept = [
    { contribution: alpha, declaration: plain('alpha') },
    { contribution: gamma, declaration: plain('gamma') },
  ].map(({ contribution, declaration }) => ({
    candidate: { contribution, declaration, definitionKey: definitionKey(declaration.reference) },
    targets: [],
  }))
  const adopted = await registrar.adopt(w.context, {
    scope,
    operationId: 'adopt',
    expectedAdoptionRevision: 1,
    expectedDeclarationRevision: 2,
    collection: {
      scope,
      declarationRevision: 2,
      digest: selectionDigest({ scope, expectedDeclarationRevision: 2 }, kept),
    },
    complete: [alpha, gamma].map(contribution => ({ contribution, selectedTargets: [] })),
  })
  if (adopted.kind !== 'adopted') throw new Error(JSON.stringify(adopted))
  expect(adopted.basis.selectedDefinitions.map(each => each.definitionId).toSorted()).toEqual([
    'alpha',
    'gamma',
  ])
})

it('registers nothing when the copy kept for one declaration is another body, and leaves no copy of the declarations before it', async () => {
  const w = await setup(plain('beta'))
  const { registrar, sql } = w.services()
  expect(await registrar.contribute(w.context, w.command('first', [plain('beta')]))).toMatchObject({
    kind: 'registered',
  })
  const republished = [plain('alpha'), plain('beta', 'b'), plain('gamma')]
  w.publish(...republished)
  const before = { leases: leases(w), copies: copies(w), revision: revision(w) }
  expect(before.copies).toEqual(['beta'])
  const refused = { kind: 'conflict', reason: 'definition', member: 1 }
  expect(await registrar.contribute(w.context, w.command('second', republished))).toEqual(refused)
  expect({ leases: leases(w), copies: copies(w), revision: revision(w) }).toEqual(before)
  expect(await sql.observe(w.binding('second', republished))).toMatchObject({
    record: { state: 'aborted', result: refused },
  })
  expect(await registrar.contribute(w.context, w.command('second', republished))).toEqual(refused)
  const others = [plain('alpha'), plain('gamma')]
  expect(await registrar.contribute(w.context, w.command('third', others))).toMatchObject({
    kind: 'registered',
    contributions: [{ state: 'active' }, { state: 'active' }],
  })
})

it('takes a contribution only when the scope has room for every lease of it: 128 fit, one more does not, and nothing of the one refused is registered', async () => {
  const many = Array.from({ length: 129 }, (_, at) => plain(`definition-${String(at)}`))
  const w = await setup(...many)
  const { registrar } = w.services()
  const most = many.slice(0, 127)
  expect(await registrar.contribute(w.context, w.command('most', most))).toMatchObject({
    kind: 'registered',
  })
  expect(leases(w)).toHaveLength(127)
  expect(await registrar.contribute(w.context, w.command('two', many.slice(127)))).toEqual({
    kind: 'limited',
    resource: 'contributions',
  })
  expect(leases(w)).toHaveLength(127)
  expect(copies(w)).toHaveLength(127)
  expect(revision(w)).toBe(1)
  expect(
    await registrar.contribute(w.context, w.command('one', many.slice(127, 128))),
  ).toMatchObject({ kind: 'registered', declarationRevision: 2 })
  expect(leases(w)).toHaveLength(128)
  expect(await registrar.contribute(w.context, w.command('late', many.slice(128)))).toEqual({
    kind: 'limited',
    resource: 'contributions',
  })
})

it('answers for the whole command with the first declaration its original source does not confirm, and accepts no operation', async () => {
  const w = await setup(plain('alpha'), plain('gamma'))
  const { registrar, sql } = w.services()
  const unpublished = [plain('alpha'), plain('beta'), plain('gamma')]
  expect(await registrar.contribute(w.context, w.command('unpublished', unpublished))).toEqual({
    kind: 'unavailable',
    owner: 'example',
    member: 1,
  })
  expect(await sql.observe(w.binding('unpublished', unpublished))).toEqual({ kind: 'absent' })
  const changed = [plain('alpha'), plain('gamma', 'c')]
  expect(await registrar.contribute(w.context, w.command('changed', changed))).toEqual({
    kind: 'conflict',
    reason: 'definition',
    member: 1,
  })
  expect(leases(w)).toEqual([])
  expect(copies(w)).toEqual([])
})

it('refuses the whole command, naming no declaration, when one of them is outside what the registrar was delegated', async () => {
  const w = await setup(plain('alpha'), plain('beta'))
  const { registrar, sql } = w.services()
  const bound = {
    capabilityId: 'elsewhere',
    enforcementKey: 'act',
    implementationRef: 'elsewhere/1',
    action: 'act',
    interpretationRef: 'elsewhere-policy/1',
  }
  for (const outside of [
    { ...plain('beta'), enforcementBindings: [bound] },
    { ...plain('beta'), reference: { ...plain('beta').reference, ownerId: 'another-owner' } },
  ]) {
    const mixed = [plain('alpha'), outside]
    expect(await registrar.contribute(w.context, w.command('mixed', mixed))).toEqual({
      kind: 'denied',
    })
    expect(await sql.observe(w.binding('mixed', mixed))).toEqual({ kind: 'absent' })
  }
  expect(leases(w)).toEqual([])
})

const revisions = (w: World) =>
  query(w, 'SELECT declaration_revision declared, adoption_revision adopted FROM gc_scope')[0]

it('retires every lease of one contribution when its caller goes, each exit taking one revision, and leaves the leases of another contribution alone', async () => {
  const three = [plain('alpha'), plain('beta'), plain('gamma')]
  const w = await setup(...three, plain('delta'))
  const { registrar, sql } = w.services()
  const registered = await registrar.contribute(w.context, w.command('three', three))
  const other = await registrar.contribute(w.context, w.command('other', [plain('delta')]))
  if (registered.kind !== 'registered' || other.kind !== 'registered') throw new Error('fixture')
  expect(revisions(w)).toEqual({ declared: 2, adopted: 0 })
  expect(await sql.retireContribution(w.binding('three', three))).toMatchObject({
    kind: 'applied',
    response: { kind: 'retired', binding: w.binding('three', three), epoch: 'first' },
  })
  expect(leases(w).map(row => [row.definition, row.state])).toEqual([
    ['alpha', 'released'],
    ['beta', 'released'],
    ['delta', 'active'],
    ['gamma', 'released'],
  ])
  expect(revisions(w)).toEqual({ declared: 5, adopted: 3 })
  expect(await sql.observe(w.binding('three', three))).toMatchObject({
    record: { state: 'committed', result: registered },
  })
  expect(await sql.retireContribution(w.binding('three', three))).toMatchObject({
    kind: 'applied',
    response: { kind: 'retired' },
  })
  expect(revisions(w)).toEqual({ declared: 5, adopted: 3 })
})

it('retires what is left of a contribution one of whose leases was withdrawn on its own: the withdrawn one is not released twice', async () => {
  const three = [plain('alpha'), plain('beta'), plain('gamma')]
  const w = await setup(...three)
  const { registrar, sql } = w.services()
  const registered = await registrar.contribute(w.context, w.command('three', three))
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const beta = registered.contributions[1]?.contribution
  if (beta === undefined) throw new Error('fixture')
  expect(
    await registrar.withdraw(w.context, { operationId: 'drop-beta', contribution: beta }),
  ).toMatchObject({ kind: 'released' })
  expect(revisions(w)).toEqual({ declared: 2, adopted: 1 })
  expect(await sql.retireContribution(w.binding('three', three))).toMatchObject({
    kind: 'applied',
    response: { kind: 'retired' },
  })
  expect(leases(w).map(row => row.state)).toEqual(['released', 'released', 'released'])
  // Two exits were left to make, one revision of each kind for each: a third would read 5 and 4.
  expect(revisions(w)).toEqual({ declared: 4, adopted: 3 })
})

it('seals a contribution of several declarations that a crash left accepted and unfinished, and registers none of its leases afterwards', async () => {
  const three = [plain('alpha'), plain('beta'), plain('gamma')]
  const w = await setup(...three)
  const { sql } = w.services()
  await sql.accept({
    principalRef: w.principalRef,
    epoch: 'first',
    transactionDomain: w.activation.domain.transactionDomain,
    request: { owner: 'contribute', command: w.command('pending', three) },
  })
  expect(await sql.observe(w.binding('pending', three))).toMatchObject({
    record: { state: 'accepted' },
  })
  await w.activation.control({
    kind: 'bootstrap',
    input: { scope: w.scope, epoch: 'second', previousEpoch: 'first' },
  })
  const successor = w.services({ epoch: 'second' })
  expect(await successor.registrar.contribute(w.context, w.command('pending', three))).toEqual({
    kind: 'conflict',
    reason: 'basis',
  })
  expect(await successor.sql.observe(w.binding('pending', three))).toMatchObject({
    record: { state: 'aborted', result: { kind: 'sealed' } },
  })
  expect(leases(w)).toEqual([])
  expect(copies(w)).toEqual([])
})
