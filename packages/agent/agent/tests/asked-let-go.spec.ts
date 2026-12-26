import { expect, it } from 'vitest'
import type { FixedModelRequest } from '@omne-harness/model-contract'
import { DONE, driveOver, target } from './drive-support.ts'
import { collectGarbage } from './garbage.ts'
import { evidence } from './journal-support.ts'

const TO_SEND = DONE.slice(0, -2)
const ANSWER = DONE.at(-1)!

/** Asks the model for call 2 of the record, as the drive does, and keeps only a weak hold of what it asked with. */
async function asked() {
  const world = driveOver({ before: TO_SEND })
  const read = await world.read()
  const request = { kind: 'llm', messages: ['x'.repeat(1_000)] } as unknown as FixedModelRequest
  const call = { kind: 'asked', call: 2, target: target('model', 2), request: null } as const
  await world.drive.models.send(read, call as never, new Set(), {
    request,
    source: evidence('request'),
  })
  return { ...world, request: new WeakRef(request) }
}

it('lets go of what a model call was asked with once the record feeds the call, while the drive lives on', async () => {
  const { drive, request } = await asked()
  await collectGarbage()
  expect(request.deref()).toBeDefined()
  drive.models.letGo({ calls: [{ call: 2, fed: false }] } as never)
  await collectGarbage()
  expect(request.deref()).toBeDefined()
  drive.models.letGo({ calls: [{ call: 2, fed: true }] } as never)
  await collectGarbage()
  expect(request.deref()).toBeUndefined()
})

it('does so at the step that reads the answer', async () => {
  const { drive, run, request, write } = await asked()
  write(ANSWER)
  expect(await run()).toBeNull()
  await collectGarbage()
  expect(request.deref()).toBeUndefined()
  expect(drive.models).toBeDefined()
})
