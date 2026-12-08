import type { SessionId } from '@omne-harness/session-contract'
import {
  sessionObservationKey,
  type SessionObservationService,
} from '@omne-harness/session-observation/cordis'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import type { ReleaseTree } from '../support/release-tree.ts'
import { bodyOf } from '../r9/support.ts'
import type { LoginAccess } from '../model/public-stream-support.ts'

const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

const ECHO = JSON.stringify({
  command: 'execute',
  intent: 'test call',
  params: { script: 'echo observed' },
})

export function heldToolTurn(): Readonly<{
  script: GatewayScript
  held(): number
  release(): void
}> {
  const waiting: (() => void)[] = []
  const script: GatewayScript = ({ body }) => {
    const serving = {
      model: (JSON.parse(body) as { model?: string }).model ?? 'm',
      provider: 'OpenAI',
    }
    const afterTool = body.includes('"role":"tool"')
    const head = sse([
      { ...serving, choices: [{ delta: { content: afterTool ? 'All' : 'Checking.' } }] },
    ]).replace('data: [DONE]\n\n', '')
    const tail = afterTool
      ? sse([
          { choices: [{ delta: { content: ' done.' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ])
      : sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_echo',
                      type: 'function',
                      function: { name: 'Shell', arguments: ECHO },
                    },
                  ],
                },
              },
            ],
          },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ])
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: head,
      rest: { after: new Promise<void>(resolve => waiting.push(resolve)), body: tail },
    }
  }
  return {
    script,
    held: () => waiting.length,
    release() {
      for (const resolve of waiting.splice(0)) resolve()
    },
  }
}

/** A reply the gateway streams on its own clock: the head at once, the rest after `milliseconds`, whoever watches. */
export function timedReply(milliseconds: number, head: string, rest: string): GatewayScript {
  return ({ body }) => {
    const serving = {
      model: (JSON.parse(body) as { model?: string }).model ?? 'm',
      provider: 'OpenAI',
    }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([{ ...serving, choices: [{ delta: { content: head } }] }]).replace(
        'data: [DONE]\n\n',
        '',
      ),
      rest: {
        after: new Promise<void>(resolve => setTimeout(resolve, milliseconds)),
        body: sse([
          { choices: [{ delta: { content: rest } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]),
      },
    }
  }
}

export function observationService(tree: ReleaseTree): SessionObservationService<unknown> {
  const service = tree.scope.get(sessionObservationKey) as
    | SessionObservationService<unknown>
    | undefined
  if (service === undefined) throw new Error('sessionObservation is not on the tree')
  return service
}

export function openObservation(
  tree: ReleaseTree,
  access: LoginAccess,
  session: string,
  signal: AbortSignal,
) {
  return observationService(tree).open({
    access: { ...access, session: session as SessionId },
    signal,
  })
}

export async function emptySession(tree: ReleaseTree): Promise<string> {
  const created = await tree.cli(['create-session', '--definition', 'coding'])
  if (created.status !== 0) throw new Error(created.stderr)
  return String(bodyOf(created)['session'])
}

export async function sendInput(tree: ReleaseTree, session: string, text: string): Promise<void> {
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  if (sent.status !== 0) throw new Error(sent.stderr)
}
