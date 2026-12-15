// @module-tag slow
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bodyOf, runOmne, type CliRun } from '../../r9/support.ts'
import {
  PLACES,
  startLabDaemon,
  underBoth,
  until,
  type LabDaemon,
  type Placed,
} from '../../support/lab-placement.ts'
import {
  protocolClients,
  readHistoryPage,
  savedCredentials,
} from '../../support/protocol-clients.ts'

const WORDS = 'first turn before removal'
const AFTER = 'turn after removal'
const SCRIPT = {
  steps: [
    { when: { has: [WORDS] }, say: 'first done' },
    { when: { has: [AFTER] }, say: 'after done' },
  ],
}

const ENDED = /run\.terminal: .* ended: /u

function runsIn(text: string): number {
  return text.split('\n').filter(line => ENDED.test(line)).length
}

async function removedMemberImmediateRequest(world: Placed): Promise<unknown> {
  const slots = PLACES[world.placement]
  const tag = `${world.placement}-${randomBytes(3).toString('hex')}`
  const createdOrg = await world.omne(
    ['create-organization', '--name', `team-${tag}`, '--governance-model-id', 'default-team'],
    slots.tenant,
  )
  if (createdOrg.status !== 0)
    throw new Error(`create-organization failed: ${createdOrg.stdout}${createdOrg.stderr}`)
  const team = String(bodyOf(createdOrg)['organizationId'])
  const ownerTeamTenant = String(bodyOf(createdOrg)['tenantId'])

  const switchedOwner = await world.omne(
    ['switch-current-tenant', '--tenant-id', ownerTeamTenant],
    slots.tenant,
  )
  if (switchedOwner.status !== 0)
    throw new Error(
      `switch-current-tenant owner failed: ${switchedOwner.stdout}${switchedOwner.stderr}`,
    )

  const bobHome = join(world.lab.root, `bob-${tag}`)
  const bobCredential = `pw-${randomBytes(8).toString('hex')}`
  const bobLogin = `bob-${tag}`
  const bobOmne = (args: readonly string[], slot?: number): Promise<CliRun> =>
    runOmne({
      args,
      home: bobHome,
      server: slot === undefined ? world.lab.origin : world.lab.at(slot),
      cwd: world.lab.root,
      credential: bobCredential,
    })

  const registeredBob = await bobOmne(['register', '--login-identifier', bobLogin], slots.tenant)
  if (registeredBob.status !== 0)
    throw new Error(`bob register failed: ${registeredBob.stdout}${registeredBob.stderr}`)
  const bobAccount = String(bodyOf(registeredBob)['accountId'])
  const loggedInBob = await bobOmne(['login', '--login-identifier', bobLogin], slots.tenant)
  if (loggedInBob.status !== 0)
    throw new Error(`bob login failed: ${loggedInBob.stdout}${loggedInBob.stderr}`)

  const invited = await world.omne(
    ['issue-member-invitation', '--invited-login-identifier', bobLogin],
    slots.tenant,
  )
  if (invited.status !== 0)
    throw new Error(`issue-member-invitation failed: ${invited.stdout}${invited.stderr}`)

  const received = await bobOmne(['query-received-invitations'], slots.tenant)
  const invitations = bodyOf(received)['invitations'] as { invitationId: string }[]
  const accepted = await bobOmne(
    ['accept-member-invitation', '--invitation-id', invitations[0]!.invitationId],
    slots.tenant,
  )
  if (accepted.status !== 0)
    throw new Error(`accept-member-invitation failed: ${accepted.stdout}${accepted.stderr}`)

  const memberships = bodyOf(await bobOmne(['query-own-memberships'], slots.tenant))[
    'memberships'
  ] as { organizationId: string; tenantId: string }[]
  const bobTeamTenant = memberships.find(item => item.organizationId === team)!.tenantId

  const switchedBob = await bobOmne(
    ['switch-current-tenant', '--tenant-id', bobTeamTenant],
    slots.tenant,
  )
  if (switchedBob.status !== 0)
    throw new Error(`switch-current-tenant bob failed: ${switchedBob.stdout}${switchedBob.stderr}`)

  const createdSession = await bobOmne(['create-session', '--definition', 'coding'], slots.first)
  const bobSession = String(bodyOf(createdSession)['session'])
  if (bobSession === '')
    throw new Error(`bob create-session failed: ${createdSession.stdout}${createdSession.stderr}`)

  const firstTurn = await bobOmne(['send-input', '--session', bobSession, '--text', WORDS])
  if (firstTurn.status !== 0)
    throw new Error(`bob first send-input failed: ${firstTurn.stdout}${firstTurn.stderr}`)
  await until(async () => {
    const history = (await bobOmne(['read-history', '--session', bobSession])).stdout
    return runsIn(history) >= 1
  }, 'bob first turn to end')

  const removed = await world.omne(
    [
      'remove-member',
      '--organization-id',
      team,
      '--account-id',
      bobAccount,
      '--expected-role',
      'member',
    ],
    slots.tenant,
  )
  if (removed.status !== 0)
    throw new Error(`remove-member failed: ${removed.stdout}${removed.stderr}`)

  const bobClients = protocolClients(world.lab.origin, savedCredentials(bobHome))
  const afterSend = await bobOmne(['send-input', '--session', bobSession, '--text', AFTER])
  const afterRead = await readHistoryPage(bobClients, bobTeamTenant, bobSession)
  return {
    afterSend: afterSend.result?.['outcome'] ?? 'failed',
    afterRead: afterRead.outcome,
  }
}

describe('K2-1 member removal across worker processes', () => {
  let lab: LabDaemon | undefined
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-member-removed', script: SCRIPT })
  }, 240_000)
  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it.fails(
    'denies the very next session request on another worker once remove-member has committed',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'member-removed', removedMemberImmediateRequest)
      expect(seen.together).toEqual({ afterSend: 'denied', afterRead: 'denied' })
      expect(seen.apart).toEqual(seen.together)
    },
  )
})
