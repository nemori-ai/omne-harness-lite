import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  CALENDAR_SUPPLY_POLICY_VERSION,
  createCalendarSupplyApplication,
} from '@omne-harness/calendar'
import {
  calendarCallContextSchema,
  calendarIdSchema,
  instantSchema,
} from '@omne-harness/calendar-contract'
import { createCalendarSourceAdapters, shippedCalendarSupplyInputs } from '../../src/index.ts'
import { openJointWorld, scope } from '../joint-world.ts'
import { gitHub, sendUndated } from '../sources/fixtures.ts'

const raw = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../data/seeds/raw/${name}`, import.meta.url), 'utf8'))
const yearsOf = (bundle: string) => JSON.parse(raw(bundle).primary).Years
const notices = JSON.stringify({
  Years: { ...yearsOf('lanceliao-bundle.json'), ...yearsOf('gov-cn-2027-bundle.json') },
})
const transcription = raw('cg-bundle-2027.json')

it('publishes the Chinese calendar from what its repositories hold, with only what the release ships', async () => {
  const { options } = await gitHub((path, response) => {
    const file = path.split('/').slice(4).join('/')
    if (file === 'holidayAPI.json') sendUndated(response, notices)
    else
      sendUndated(
        response,
        file === 'data/index.json' ? transcription.index : transcription.years[file],
      )
  })
  const shipped = shippedCalendarSupplyInputs()
  const world = await openJointWorld()
  try {
    const supply = createCalendarSupplyApplication({
      ...world,
      sourceAdapters: createCalendarSourceAdapters({ ...shipped.sourceOptions, ...options }),
      independenceRegistry: shipped.independenceRegistry,
      authority: { check: async () => ({ kind: 'allowed', authorityGuardRefs: ['test'] }) },
      clock: { now: () => instantSchema.parse('2026-12-30T00:00:00.000Z') },
    })
    const context = calendarCallContextSchema.parse({
      principalRef: 'system-maintainer',
      owner: { kind: 'system', systemScopeRef: scope },
      actor: { kind: 'system', actorRef: 'test-runner' },
      authContextRef: 'test-authority',
      requestId: 'r1',
      originatingSessionRef: null,
    })
    const calendar = {
      calendarId: calendarIdSchema.parse('cn-legal-holidays'),
      policyVersion: CALENDAR_SUPPLY_POLICY_VERSION,
    }
    expect(
      await supply.refresh(context, { ...calendar, operationKey: 'after-the-notice' }),
    ).toMatchObject({
      kind: 'ok',
      value: { kind: 'recorded', receipt: { disposition: 'published' } },
    })
    expect(await supply.health(context, calendar)).toMatchObject({
      kind: 'ok',
      value: { coverageEnd: '2027-12-31', consecutiveFailures: 0, failingSince: null },
    })
    supply.stop()
  } finally {
    await world.close()
  }
})
