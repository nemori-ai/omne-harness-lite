import { describe, expect, it } from 'vitest'
import type { SessionPlace } from '@omne-harness/session-contract'
import {
  EXAMINATION_PURPOSE,
  examinerCreation,
} from '../../../src/rows/goal-session/examiner-calls.ts'

const adoption = (name: string) => ({
  owner: 'release',
  name,
  revision: '1',
  digest: `sha256:${name}`,
})
const RESOLVED = {
  candidate: adoption('examiner'),
  execution: adoption('generic'),
  entryContract: adoption('chat'),
  requiredIdentities: [],
  tenantDefaults: adoption('defaults'),
} as never
const FIXED = {
  permission: 'auto_permission',
  environment: adoption('local'),
  collaboration: 'auto-drive',
} as const
const NOWHERE: SessionPlace = { workspace: null, workspaceAttachment: null }
const EXAMINER = { definition: 'examiner', model: 'some/model' }
describe('what a session that examines for a goal is created with', () => {
  it('nobody attends it, it asks nobody and does not drive itself, whatever the definition fixes; it runs as that definition in the environment the definition fixes', () => {
    expect(examinerCreation(EXAMINER, RESOLVED, FIXED, NOWHERE)).toEqual({
      candidate: adoption('examiner'),
      execution: adoption('generic'),
      entryContract: adoption('chat'),
      requiredIdentities: [],
      definition: { name: 'examiner', candidate: adoption('examiner') },
      purpose: EXAMINATION_PURPOSE,
      workspace: null,
      workspaceAttachment: null,
      modes: {
        kind: 'explicit',
        value: {
          permission: 'bypass-permissions',
          environment: adoption('local'),
          collaboration: 'co-work',
        },
      },
      initial: null,
      attendance: 'unattended',
      noHandoff: true,
    })
    expect(EXAMINATION_PURPOSE).toBe('goal-examination')
  })

  it('starts on the model the tenant set for examinations, where the definition names a model to start on', () => {
    const basis = { owner: 'release', record: 'examiner/model', revision: '1', digest: 'sha256:m' }
    const first = { name: 'the/definition-default', basis }
    const withModel = { ...(RESOLVED as object), initialModelSelection: first } as never
    expect(examinerCreation(EXAMINER, withModel, FIXED, NOWHERE)).toMatchObject({
      initialModelSelection: { name: 'some/model', basis },
    })
    expect(examinerCreation(EXAMINER, RESOLVED, FIXED, NOWHERE)).not.toHaveProperty(
      'initialModelSelection',
    )
  })

  it('works at the place it is given', () => {
    const place = { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@1' } }
    expect(examinerCreation(EXAMINER, RESOLVED, FIXED, place)).toMatchObject(place)
  })

  it('is not made while the definition cannot be used: the tenant has none of that name, it cannot be read, or it fixes no modes', () => {
    expect(examinerCreation(EXAMINER, undefined, FIXED, NOWHERE)).toBeUndefined()
    expect(examinerCreation(EXAMINER, 'unavailable', FIXED, NOWHERE)).toBeUndefined()
    expect(examinerCreation(EXAMINER, RESOLVED, undefined, NOWHERE)).toBeUndefined()
  })
})
