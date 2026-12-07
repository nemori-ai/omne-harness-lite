import { expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import { memoryAccess, memoryOtherAccess } from '@omne-harness/session-contract/testing'
import { sqlScene } from '../../../../../packages/session/session-adapters/tests/fixtures/sql-scene.ts'
import {
  instance,
  ok,
  operation,
} from '../../../../../packages/session/session-adapters/tests/fixtures/common-journal.ts'
import { loopOpen, pendingCaptureAction } from '../governance/pending-capture-action.ts'

const AGENT = { owner: 'test', name: 'agent-definition', revision: '1', digest: 'test:agent' }

it('qualifies durable original action facts after Journal replacement and rejects a changed action', async () => {
  const scene = await sqlScene('action-qualification', { storage: 'real' })
  try {
    const { access, execution, view } = scene
    const accessToExecution = { ...access, execution }
    const definition = { owner: 'tool', name: 'Shell', revision: '1', digest: 'fixture:shell' }
    const open = loopOpen({
      access,
      execution,
      operation: operation('open'),
      instance: instance(),
      grant: scene.grant,
      initial: [scene.initial],
      definition: AGENT,
    })
    const { request, toolRequests, advance } = await pendingCaptureAction(scene, open, definition)
    const sourcesOf = (journal: typeof view) => ({
      entries: journal.entries,
      materials: journal.materials,
      loops: journal.loopJournal,
      toolRequests,
    })
    const first = ok(await createAgentActionQualification(sourcesOf(view)).qualify(request))
    const originalRecord = ok(await view.loopJournal.loadLoop(accessToExecution))
    expect(first.revision).toBe(originalRecord.revision)
    expect(first.agentDefinition).toEqual(originalRecord.definition)
    expect(first.agentDefinition).not.toEqual(definition)
    const recovered = createAgentActionQualification(sourcesOf(scene.fresh()))
    expect(ok(await recovered.qualify(request))).toEqual(first)
    expect(
      await recovered.qualify({ ...request, tenant: memoryOtherAccess('other', 'other').tenant }),
    ).toHaveProperty('failure')
    const otherSession = scene.journals.forSession({
      ...access,
      session: memoryAccess('tester', 'another-session').session,
    })
    expect(
      await createAgentActionQualification(sourcesOf(otherSession)).qualify(request),
    ).toHaveProperty('failure')
    const changed = await advance({ changed: true }, 'change-action')
    expect(await recovered.qualify(request)).toMatchObject({ failure: { kind: 'denied' } })
    expect(changed.request.effectiveArguments).toBe('{"changed":true}')
    const next = ok(await recovered.qualify(changed.request))
    expect(next.revision).not.toBe(first.revision)
    expect(next.history).not.toEqual(first.history)
  } finally {
    await scene.close()
  }
}, 30_000)
