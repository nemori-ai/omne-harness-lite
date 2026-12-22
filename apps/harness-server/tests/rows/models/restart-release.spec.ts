// @module-tag slow
// Real processes: the gateway holds a Models chat, the server is killed while the call waits, and
// starts again on the same state. The new process takes the Model call over, the call gets how it
// ended, once, and nothing is sent to the model a second time (C7). In process there is no state
// lock, so a call of an earlier run cannot be taken over: this needs real processes.
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  startServer,
  writeOperator,
  type ServerHandle,
} from '../../r9/support.ts'
import { chatRequestOf } from '../../../src/lab/model-gateway/wire-request.ts'
import { interfacePath } from '../../fixtures/gateway-wire.ts'
import { plan } from '../../support/planned-calls.ts'
import { toolLedger } from '../../support/release-tree.ts'
import { lastSpelledAt } from '../../support/tools-flow.ts'
import {
  diagnosticsBodyOf,
  registerAndLogin,
  startScenarioGateway,
  type Cli,
  type ScenarioAnswer,
} from '../session-diagnostics/support.ts'
import { models } from './support.ts'

const HELD = 'models-restart-prompt'
const CREDENTIAL = 'erin-pw-MODELS-RESTART-4b1d'

const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

type Message = Readonly<{ role: string; content: unknown }>

/** The agent's turn: the planned calls of the last user message, once; after any tool result, done. */
function agentAnswer(body: string): ScenarioAnswer {
  const { model = 'm', messages = [] } = JSON.parse(body) as {
    model?: string
    messages?: Message[]
  }
  const at = lastSpelledAt(messages, /PLAN /u)
  const found = /PLAN (.*) END/su.exec(JSON.stringify(messages[at]?.content ?? ''))?.[1]
  const answered = messages.slice(at + 1).some(message => message.role === 'assistant')
  const serving = { model }
  if (found === undefined || answered)
    return {
      kind: 'answer',
      status: 200,
      contentType: 'text/event-stream',
      body: sse([{ ...serving, choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }]),
    }
  const steps = JSON.parse(JSON.parse(`"${found}"`) as string) as {
    tool: string
    command: string
    params: unknown
  }[][]
  const calls = (steps[0] ?? []).map((call, index) => ({
    index,
    id: `call_${String(index)}`,
    type: 'function',
    function: {
      name: call.tool,
      arguments: JSON.stringify({ command: call.command, params: call.params }),
    },
  }))
  return {
    kind: 'answer',
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      { ...serving, choices: [{ delta: { tool_calls: calls } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]),
  }
}

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

describe('a Models call across a restart of the server, real processes (C7)', () => {
  it(
    'the call waiting for its Model call when the server is killed gets how that call ended, once, and nothing is sent again',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      let held = 0
      // The gateway passes a request on as the interface speaks it; the script reads it as a chat request.
      const gateway = await startScenarioGateway(request => {
        const pathname = new URL(request.path, 'https://127.0.0.1').pathname
        const body = chatRequestOf(interfacePath(pathname, request.body), request.body)
        const tools = (JSON.parse(body) as { tools?: unknown[] }).tools ?? []
        if (body.includes(HELD) && tools.length === 0) {
          held += 1
          return { kind: 'hold' }
        }
        return agentAnswer(body)
      })
      const scratch = newScratch('models-restart-')
      const port = await freePort()
      const operatorPath = join(scratch.base, 'operator.json')
      writeOperator(
        operatorPath,
        // The agent asks its next step while the Models call still holds a share of the tenant.
        operatorLayer({
          storageRoot: scratch.storageRoot,
          port,
          modelRoute: gateway.url,
          unacknowledgedResults: 8,
        }),
      )
      const start = () =>
        startServer({
          stateRoot: scratch.stateRoot,
          operatorPath,
          port,
          extraCaPath: gateway.certPath,
        })
      let server: ServerHandle = await start()
      stops.push(async () => {
        await server.kill()
        await gateway.close()
        scratch.remove()
      })
      const home = join(scratch.base, 'home-erin')
      const cli: Cli = (args, credential) =>
        runOmne({
          args: [...args],
          home,
          server: `http://127.0.0.1:${String(port)}`,
          cwd: scratch.base,
          ...(credential === undefined ? {} : { credential }),
        })
      await registerAndLogin(cli, 'erin', CREDENTIAL)
      const listed = bodyOf(await cli(['list-models']))
      const route = String(
        (listed['models'] as { route: string; selectable: boolean }[]).find(item => item.selectable)
          ?.route,
      )
      const created = await cli(['create-session', '--definition', 'coding'])
      expect(created.status, created.stderr).toBe(0)
      const session = String(bodyOf(created)['session'])
      const mode = bodyOf(await cli(['read-permission-mode', '--session', session]))
      const bypass = [
        '--mode',
        'bypass-permissions',
        '--expected-revision',
        String(mode['revision']),
      ]
      expect((await cli(['change-permission-mode', '--session', session, ...bypass])).status).toBe(
        0,
      )
      const text = plan([models('chat', { model: route, prompt: HELD })])
      expect((await cli(['send-input', '--session', session, '--text', text])).status).toBe(0)

      const modelsRow = () => toolLedger(scratch.storageRoot).find(row => row.tool === 'Models')
      const toolPhase = async (): Promise<string | undefined> => {
        const body = diagnosticsBodyOf(
          await cli(['read-session-diagnostics', '--session', session, '--json']),
        )
        const calls = body?.runs[0]?.['toolCalls'] as
          | readonly Readonly<{ state?: Readonly<{ phase?: string }> }>[]
          | undefined
        return calls?.[0]?.state?.phase
      }
      const waitFor = async (ready: () => Promise<boolean>, what: string): Promise<void> => {
        const deadline = Date.now() + 120_000
        while (!(await ready())) {
          if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      }
      await waitFor(
        async () => held === 1 && (await toolPhase()) === 'suspended',
        'the chat to wait for its Model call',
      )
      await server.kill()
      const before = modelsRow()
      expect(before?.waits.some(wait => wait.phase === 'open')).toBe(true)
      const call = before?.call
      server = await start()

      await waitFor(
        async () => (await toolPhase()) === 'settled',
        'the chat to take how its Model call ended',
      )
      expect((await server.stop()).code).toBe(0)
      expect(modelsRow()).toMatchObject({ call, waits: [{ phase: 'closed', cause: 'continued' }] })
      expect(held).toBe(1)
    },
  )
})
