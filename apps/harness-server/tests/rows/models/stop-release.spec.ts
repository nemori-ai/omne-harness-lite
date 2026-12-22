// @module-tag slow
// Starts the release tree: a program calls Models chat and the gateway holds its request. A person
// stops the program: the wait closes, Models cancels its Model call, the call ends interrupted after
// one send, and its end reaches the session as a reminder that wakes nobody. The session of another
// held chat is archived instead: the session refuses the result, and Model abandons it.
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { modelCallOf } from './support.ts'

const HELD = 'models-held-prompt'
const LATE = 'ended after the call stopped waiting'

// Each new user message `start: models <mark> <model>` runs one program that asks that model one held question.
const programs = toolCallsByRequest(body => {
  const last = (
    JSON.parse(body) as { messages?: { role: string; content: unknown }[] }
  ).messages?.at(-1)
  if (last?.role !== 'user') return []
  const found = /start: models ([a-z]+) (\S+?)["\\]/u.exec(JSON.stringify(last.content))
  if (found === null) return []
  const [, mark, model] = found
  const code = `return await Models.chat({ model: ${JSON.stringify(model)}, prompt: "${HELD} ${String(mark)}" })`
  return [
    {
      id: `call_${String(mark)}`,
      tool: 'Code',
      arguments: JSON.stringify({ command: 'execute', intent: 'test call', code }),
    },
  ]
})

/** The programs; a Models chat whose prompt is held waits until the test lets it go. */
function holding() {
  const held: string[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const script: GatewayScript = async request => {
    const body = JSON.parse(request.body) as { tools?: unknown[] }
    if (!request.body.includes(HELD) || (body.tools ?? []).length > 0) return programs(request)
    held.push(request.body)
    await gate
    return toolCallsByRequest(() => [])(request)
  }
  return { script, held, release: () => release() }
}

async function chatModel(tree: ReleaseTree, tenant: TenantId): Promise<string> {
  const listed = await tree.clients.model['list-models']({ tenant, kind: 'llm' })
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  const [first] = (listed.body.models as readonly { route: string; selectable: boolean }[]).filter(
    item => item.selectable,
  )
  if (first === undefined) throw new Error('no chat model can be used')
  return first.route
}

/** Starts a session whose program holds one chat, and waits until its Model call was sent and Tool waits for it. */
async function heldChat(tree: ReleaseTree, held: readonly string[], model: string, mark: string) {
  const before = held.length
  const session = await tree.startSession(`start: models ${mark} ${model}`)
  const row = await pollUntil(
    `the ${mark} chat to wait for its Model call`,
    () =>
      toolLedger(tree.storageRoot).find(
        item => item.tool === 'Models' && item.waits.some(w => w.phase === 'open'),
      ),
    found => found !== undefined && held.length > before,
  )
  return { session, call: row?.call ?? '' }
}

const lateReminders = async (tree: ReleaseTree, session: string) =>
  (await historyOf(tree, session)).filter(
    entry => entry.kind === 'message.system_reminder' && JSON.stringify(entry).includes(LATE),
  )

describe('a Models call stopped or left by its session, on the release tree (C5, C6)', () => {
  it(
    'stopping the program cancels the Model call and its end reaches the session without waking it; an archived session lets Model abandon it',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, held, release } = holding()
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const llm = await chatModel(tree, tenant)

        const stop = await heldChat(tree, held, llm, 'stop')
        const [program] = toolCallReferences(tree.storageRoot, 'Code')
        const stopped = await tree.cli([
          'calls',
          'stop',
          '--session',
          stop.session,
          '--call',
          String(program),
        ])
        expect(stopped.status, stopped.stderr).toBe(0)
        const state = await pollUntil(
          'the stopped Model call to be acknowledged and cleaned up',
          () => modelCallOf(tree, tenant, stop.session, stop.call, 'chat'),
          found => found.custody.kind === 'acknowledged' && found.custody.cleanup === 'released',
        )
        expect(state.phase === 'settled' && state.settlement.termination.kind).toBe('interrupted')
        expect(held.filter(body => body.includes(`${HELD} stop`))).toHaveLength(1)
        const reminders = await pollUntil(
          'the end of the stopped call to reach its session',
          () => lateReminders(tree, stop.session),
          found => found.length > 0,
        )
        expect(reminders).toHaveLength(1)
        expect(JSON.stringify(reminders[0])).toContain('it was stopped before it finished')
        await pollUntil(
          'the run of the stopped program to end',
          () => historyOf(tree, stop.session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
        const runs = (await historyOf(tree, stop.session)).filter(
          entry => entry.kind === 'run.started',
        )
        expect(runs).toHaveLength(1)

        const left = await heldChat(tree, held, llm, 'archive')
        expect(await tree.archive(left.session)).toHaveProperty('ok')
        const abandoned = await pollUntil(
          'Model to abandon the result the archived session refused',
          () => modelCallOf(tree, tenant, left.session, left.call, 'chat'),
          found => found.custody.kind === 'abandoned',
        )
        expect(abandoned.custody).toMatchObject({
          kind: 'abandoned',
          basis: { kind: 'refused', refusal: 'denied' },
        })
        expect(await lateReminders(tree, left.session)).toEqual([])
        release()
      })
      expect(exitCode).toBe(0)
    },
  )
})
