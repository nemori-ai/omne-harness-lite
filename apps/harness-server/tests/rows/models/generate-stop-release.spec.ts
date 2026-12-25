// @module-tag slow
// Starts the release tree: an agent makes an image with Models generate and the gateway holds the
// request. The turn goes on and ends while the image is made. A person then stops the call in the
// background: Model is asked to stop, the call ends interrupted after one send, and the outcome that
// comes back says it stopped and carries no image.
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolLedger,
} from '../../support/release-tree.ts'
import { IMAGE_MODEL, modelCallOf, models, turnOn } from './support.ts'

const BACKGROUND_OUTCOME = 'background-tool-execution'

/** The gateway holds every image request until the test lets it go, then refuses it. */
function holding() {
  const images: unknown[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const script: GatewayScript = async request => {
    if (typeof request.posted?.['prompt'] !== 'string') return plannedFollowing(request)
    images.push(request.posted)
    await gate
    return { status: 503, contentType: 'application/json', body: '{"error":{"code":503}}' }
  }
  return { script, images, release: () => release() }
}

describe('Models generate stopped in the background on the release tree (C4, C8)', () => {
  it(
    'the turn ends while the image is made; stopping the call stops its Model call after one send, and the outcome says it stopped with no image',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, images, release } = holding()
      // The release lets a tenant hold 20 results not yet taken; one is too few for a call in the
      // background and the next turn of the agent at once.
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        unacknowledgedResults: 8,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const tenant = tenantOf(savedTenant(tree.home))
        await turnOn(tree, tenant)
        const parameters = { prompt: 'a held lighthouse', quality: 'low' }
        // C4: the asker waits for the turn to end, which it does while the image request is held.
        await planner(tree)(session, [
          models('generate', { model: IMAGE_MODEL, parameters }, 'draw a held lighthouse'),
        ])
        expect(images).toHaveLength(1)
        const [call] = toolCallReferences(tree.storageRoot, 'Models')
        const stopped = await tree.cli([
          'calls',
          'stop',
          '--session',
          session,
          '--call',
          String(call),
        ])
        expect(stopped.status, stopped.stderr).toBe(0)

        const row = await pollUntil(
          'the generate call to end',
          () => toolLedger(tree.storageRoot).find(item => item.tool === 'Models'),
          found => found?.phase === 'settled',
        )
        const state = await pollUntil(
          'its Model call to end',
          () => modelCallOf(tree, tenant, session, row?.call ?? '', 'generate'),
          found => found.phase === 'settled',
        )
        expect(state.phase === 'settled' && state.settlement.termination.kind).toBe('interrupted')
        expect(images).toHaveLength(1)

        const outcome = await pollUntil(
          'the outcome of the stopped call to come back',
          async () =>
            (await historyOf(tree, session)).filter(
              entry =>
                entry.kind === 'message.system_reminder' &&
                (entry.payload as { source?: { owner?: string } }).source?.owner ===
                  BACKGROUND_OUTCOME,
            ),
          found => found.length > 0,
        )
        type Block = { id: string; kind: string }
        const blocks = outcome.flatMap(
          entry => (entry.payload as { message: { blocks: Block[] } }).message.blocks,
        )
        // How the call ended, as the conversation reads it: the head and the stop note end `/stopped`.
        expect(blocks.filter(block => block.id.endsWith('/stopped')).length).toBeGreaterThan(0)
        expect(blocks.some(block => block.kind === 'image')).toBe(false)
        expect(JSON.stringify(await historyOf(tree, session))).not.toContain('Models.generate.0')
        release()
      })
      expect(exitCode).toBe(0)
    },
  )
})
