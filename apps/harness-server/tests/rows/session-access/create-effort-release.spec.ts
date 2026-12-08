// @module-tag slow
import { expect, it } from 'vitest'
import { historyOf, onReleaseTree, pollUntil, sse } from '../../support/release-tree.ts'
import { send, words } from '../media-intake/support.ts'

const GLM53 = 'z-ai/glm-5.3'
type Outbound = Readonly<{ model: string; reasoning?: { effort?: string } }>

it(
  'a session created with a model and an effort sends its first request on that effort; one created without sends no effort',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const outbound: Outbound[] = []
    const script = (request: { rawBody: string }) => {
      const body = JSON.parse(request.rawBody) as Outbound
      outbound.push(body)
      return {
        status: 200,
        contentType: 'text/event-stream',
        body: sse([
          { model: body.model, provider: 'Z.AI', choices: [{ delta: { content: 'done' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]),
      }
    }
    const exitCode = await onReleaseTree({ model: GLM53, script }, async tree => {
      const ask = async (session: string, id: string) => {
        expect(await send(tree, session, id, [words(`block-${id}`, id)])).toMatchObject({
          outcome: 'succeeded',
        })
        await pollUntil(
          'the response to this input',
          () => historyOf(tree, session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
      }
      const create = async (createCallId: string, effort: 'low' | undefined) => {
        const made = await tree.clients.session['create-session']({
          createCallId,
          definition: 'coding',
          model: GLM53,
          purpose: '',
          ...(effort === undefined ? {} : { reasoningEffort: effort }),
        })
        if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
        return made.body.session
      }
      const chosen = await create('with-effort', 'low')
      await ask(chosen, 'chosen')
      // GLM 5.3 takes the unified low as low on the wire.
      expect(outbound.map(body => [body.model, body.reasoning?.effort])).toEqual([[GLM53, 'low']])
      const plain = await create('without-effort', undefined)
      await ask(plain, 'plain')
      expect(outbound.map(body => [body.model, body.reasoning?.effort])).toEqual([
        [GLM53, 'low'],
        [GLM53, undefined],
      ])
    })
    expect(exitCode).toBe(0)
  },
)
