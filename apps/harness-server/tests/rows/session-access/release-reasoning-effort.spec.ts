// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  storedModelRequests,
} from '../../support/release-tree.ts'
import { send, words } from '../media-intake/support.ts'
import { setModelEfforts } from '../../support/model-switches.ts'

it(
  'uses the saved session effort in the next outbound request on the same model',
  {
    tags: ['slow'],
    timeout: 180_000,
  },
  async () => {
    const grok = 'x-ai/grok-4.7'
    const glm = 'z-ai/glm-5.4'
    const outbound: Asked[] = []
    const exitCode = await onReleaseTree(
      {
        model: grok,
        script: ({ asked }) => {
          outbound.push(asked)
          return {
            status: 200,
            contentType: 'text/event-stream',
            body: sse([
              {
                model: asked.model,
                provider: asked.model === grok ? 'xAI' : 'Z.AI',
                choices: [{ delta: { content: 'done' } }],
              },
              { choices: [{ delta: {}, finish_reason: 'stop' }] },
            ]),
          }
        },
      },
      async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          grok,
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const target = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
        const client = tree.clients.session
        const selections = [
          [grok, 'high'],
          [grok, 'xhigh'],
          [glm, 'max'],
        ] as const
        for (const [index, [model, reasoningEffort]] of selections.entries()) {
          const change = await client['select-model']({
            ...target,
            controlId: `set-${index}`,
            model,
            reasoningEffort,
          })
          expect(change).toMatchObject({ outcome: 'succeeded', body: { model, reasoningEffort } })
          expect(await client['read-model-selection'](target)).toMatchObject({
            outcome: 'succeeded',
            body: { model, reasoningEffort },
          })
          const id = `effort-${index}`
          expect(await send(tree, session, id, [words(`block-${id}`, id)])).toMatchObject({
            outcome: 'succeeded',
          })
          await pollUntil(
            'the response to this input',
            () => historyOf(tree, session),
            entries => entries.filter(entry => entry.kind === 'run.terminal').length > index,
          )
        }
        const refused = await client['select-model']({
          ...target,
          controlId: 'unsupported',
          model: glm,
          reasoningEffort: 'xhigh',
        })
        expect(refused).toMatchObject({
          outcome: 'invalid',
          body: { detail: 'unsupported-effort' },
        })
        expect(await client['read-model-selection'](target)).toMatchObject({
          outcome: 'succeeded',
          body: { model: glm, reasoningEffort: 'max' },
        })
        expect(outbound.map(asked => [asked.model, asked.effort])).toEqual([
          [grok, 'high'],
          [grok, 'xhigh'],
          [glm, 'max'],
        ])
      },
    )
    expect(exitCode).toBe(0)
  },
)

it(
  'a session that chose no effort takes the tenant default for the model, for the next request only (C7, I-8)',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const glm = 'z-ai/glm-5.4'
    const outbound: Asked[] = []
    // The request head lives with its call: it is read while the gateway holds the call open.
    let storageRoot: string | undefined
    const recorded: unknown[] = []
    const exitCode = await onReleaseTree(
      {
        model: glm,
        script: ({ asked }) => {
          outbound.push(asked)
          for (const head of storageRoot === undefined ? [] : storedModelRequests(storageRoot))
            recorded.push(
              (head['parameters'] as { kind: string }[]).find(
                parameter => parameter.kind === 'reasoning-effort',
              ),
            )
          return {
            status: 200,
            contentType: 'text/event-stream',
            body: sse([
              { model: asked.model, provider: 'Z.AI', choices: [{ delta: { content: 'done' } }] },
              { choices: [{ delta: {}, finish_reason: 'stop' }] },
            ]),
          }
        },
      },
      async tree => {
        storageRoot = tree.storageRoot
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          glm,
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const target = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
        const ask = async (index: number) => {
          const id = `default-${index}`
          expect(await send(tree, session, id, [words(`block-${id}`, id)])).toMatchObject({
            outcome: 'succeeded',
          })
          await pollUntil(
            'the response to this input',
            () => historyOf(tree, session),
            entries => entries.filter(entry => entry.kind === 'run.terminal').length > index,
          )
        }
        await setModelEfforts(tree, { [glm]: 'high' })
        await ask(0)
        await setModelEfforts(tree, { [glm]: 'low' })
        await ask(1)
        const chosen = await tree.clients.session['select-model']({
          ...target,
          controlId: 'chosen',
          model: glm,
          reasoningEffort: 'max',
        })
        expect(chosen).toMatchObject({ outcome: 'succeeded' })
        await ask(2)
        expect(outbound.map(asked => [asked.model, asked.effort])).toEqual([
          [glm, 'high'],
          [glm, 'low'],
          [glm, 'max'],
        ])
        expect(recorded).toEqual([
          { kind: 'reasoning-effort', value: 'high', scale: 'unified', basis: 'preference' },
          { kind: 'reasoning-effort', value: 'low', scale: 'unified', basis: 'preference' },
          { kind: 'reasoning-effort', value: 'max', scale: 'unified' },
        ])
      },
    )
    expect(exitCode).toBe(0)
  },
)
