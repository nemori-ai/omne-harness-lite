// @module-tag slow
import { describe, expect, it } from 'vitest'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { mediaClientOf, noisePng } from '../media-access/support.ts'
import { uploaded } from '../media-intake/support.ts'
import { DISPATCHED, answered, call, outcomesOf, registryAs, settled } from './release-support.ts'

const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const
const GLM53 = 'z-ai/glm-5.3'

type Outbound = Readonly<{ model: string; reasoning?: { effort?: string } }>

/** The scripted model, keeping every request a dispatched agent made. GLM is served by Z.AI: its record pins that provider. */
function recording(pick: Parameters<typeof toolCallsByRequest>[0]) {
  const children: Outbound[] = []
  const inner = toolCallsByRequest(pick)
  const script: GatewayScript = async request => {
    if (request.body.includes(DISPATCHED)) children.push(JSON.parse(request.body) as Outbound)
    const answer = await inner(request)
    const glm = request.body.includes(`"model":"${GLM53}"`)
    return glm ? { ...answer, body: answer.body.replaceAll('"OpenAI"', '"Z.AI"') } : answer
  }
  return { script, children }
}

describe('the model a dispatch starts its session on, on the release tree (C104)', () => {
  it(
    'a spawn that names no definition, model or effort starts its session on the definition, the model and the effort of the dispatcher',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, children } = recording(body => {
        if (body.includes(DISPATCHED))
          return answered(body) ? [] : [call('c_report', 'report', { text: 'inherited' })]
        if (body.includes('agents: inherit') && !answered(body))
          return [call('c_spawn', 'dispatch', { mode: 'spawn', instruction: 'inherit: report' })]
        return []
      })
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const parent = String(bodyOf(created)['session'])
        const tenant = tenantOf(savedTenant(tree.home))
        const client = tree.clients.session
        const chosen = await client['select-model']({
          tenant,
          session: sessionRef(parent),
          controlId: 'choose',
          model: GLM53,
          reasoningEffort: 'medium',
        })
        expect(chosen).toMatchObject({ outcome: 'succeeded' })
        const sent = await tree.cli([
          'send-input',
          '--session',
          parent,
          '--text',
          'agents: inherit',
        ])
        expect(sent.status, sent.stderr).toBe(0)

        const registry = await registryAs(tree, parent)
        const [dispatch] = await pollUntil(
          'the spawn to be reported',
          () => registry.made(),
          made => made[0]?.state === 'reported',
        )
        if (dispatch === undefined) throw new Error('no dispatch of the parent')
        expect(dispatch.model?.name).toEqual(GLM53)
        expect(dispatch.model?.reasoningEffort).toEqual('medium')
        const read = await client['read-model-selection']({
          tenant,
          session: sessionRef(dispatch.session),
        })
        expect(read).toMatchObject({
          outcome: 'succeeded',
          body: { model: GLM53, reasoningEffort: 'medium' },
        })
        const listed = await client['list-sessions']({
          tenant,
          cursor: null,
          parent: sessionRef(parent),
        })
        if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
        expect(listed.body.sessions.map(item => [item.session, item.definition])).toEqual([
          [dispatch.session, 'coding'],
        ])
        // GLM 5.3 takes the unified medium as high on the wire.
        expect(children.length).toBeGreaterThan(0)
        expect(new Set(children.map(body => `${body.model} ${body.reasoning?.effort}`))).toEqual(
          new Set([`${GLM53} high`]),
        )
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a delegate that names a model the tenant cannot select is refused with why, and creates no session',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const script = toolCallsByRequest(body =>
        body.includes('agents: no such model') && !answered(body)
          ? [
              call('c_gone', 'dispatch', {
                mode: 'delegate',
                agent: 'coding',
                instruction: 'never runs',
                model: 'nobody/no-such-model',
              }),
            ]
          : [],
      )
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const owner = await tree.startSession('agents: no such model')
        const results = await outcomesOf(tree, owner, 1)
        expect(results).toContain(
          'model-unfit: the new session cannot start on that model: model nobody/no-such-model is not selectable: unknown-name; name another model or effort, or leave them out: Models search lists the model ids, Models inspect the efforts of one',
        )
        expect(await (await registryAs(tree, owner)).made()).toEqual([])
        const listed = await tree.clients.session['list-sessions']({
          tenant: tenantOf(savedTenant(tree.home)),
          cursor: null,
          parent: sessionRef(owner),
        })
        expect(listed).toMatchObject({ outcome: 'succeeded', body: { sessions: [] } })
      })
      expect(exitCode).toBe(0)
    },
  )
})

describe('a message that names stored media, on the release tree (C105)', () => {
  it(
    'reaches the receiver with the same reference after its words, and the medium is held',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const ids = { b: '', ref: null as unknown }
      const script = toolCallsByRequest(body =>
        body.includes('agents: pass it on') && !answered(body)
          ? [call('c_media', 'message', { to: ids.b, text: 'look at this', media: [ids.ref] })]
          : [],
      )
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const { client, tenant } = mediaClientOf(tree.port, tree.home)
        const ref = await uploaded(client, tenant, 'message-upload-1', noisePng(32, 24))
        ids.ref = ref
        expect(await client['describe-media']({ tenant, ref })).toMatchObject({
          outcome: 'succeeded',
          body: { state: 'staged' },
        })
        ids.b = await tree.startSession('hello, I am B')
        await settled(tree, ids.b)
        const a = await tree.startSession('agents: pass it on')
        const { results } = await settled(tree, a)
        expect(results).toContain(`done Agents message\n{"to":"${ids.b}"}`)

        const woken = await settled(tree, ids.b, 2)
        const got = woken.entries.filter(
          entry =>
            entry.kind === 'message.system_reminder' &&
            JSON.stringify(entry.payload).includes('look at this'),
        )
        expect(got).toHaveLength(1)
        const message = got[0]?.payload['message'] as { blocks: Record<string, unknown>[] }
        expect(message.blocks.map(block => block['kind'])).toEqual(['text', 'image'])
        expect(message.blocks[1]?.['ref']).toEqual(ref)
        expect(message.blocks[1]?.['facts']).toEqual({
          kind: 'image',
          widthPixels: 32,
          heightPixels: 24,
        })
        expect(await client['describe-media']({ tenant, ref })).toMatchObject({
          outcome: 'succeeded',
          body: { state: 'held' },
        })
        expect(JSON.stringify(await historyOf(tree, a))).not.toContain('media-unreadable')
      })
      expect(exitCode).toBe(0)
    },
  )
})
