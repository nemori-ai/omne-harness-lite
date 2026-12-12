import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { expect } from 'vitest'
import { cliOk, files, planner, plannedModel, type PlannedCall } from '../support/planned-model.ts'
import { nextCallOf } from '../support/tools-flow.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { runOmne } from '../r9/support.ts'
import {
  onReleaseTree,
  type ReleaseTree,
  type ReleaseTreeOptions,
} from '../support/release-tree.ts'

export const points = (name: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'OmneExtensionPoints',
  arguments: { command: name, params },
})
export const write = (path: string, text: string): PlannedCall =>
  files('write', { path, text, mode: 'create', parents: true })

/** A second account with its own tenant on the same server: its commands run with a home of their own. */
export async function otherTenant(tree: ReleaseTree, name = 'frank') {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'self-extension-home-')))
  const cli = (args: readonly string[], credential?: string) =>
    runOmne({
      args: [...args],
      home,
      server: `http://127.0.0.1:${String(tree.port)}`,
      cwd: home,
      ...(credential === undefined ? {} : { credential }),
    })
  const credential = `${name}-pw-self-extension-4c1d`
  expect((await cli(['register', '--login-identifier', name], credential)).status).toBe(0)
  expect((await cli(['login', '--login-identifier', name], credential)).status).toBe(0)
  return { cli, home, port: tree.port }
}

/** The system text of each request the scripted model was sent, in order. */
export function recordingModel(): Readonly<{
  script: GatewayScript
  systems: string[]
  bodies: string[]
}> {
  const systems: string[] = []
  const bodies: string[] = []
  return {
    systems,
    bodies,
    script: input => {
      bodies.push(input.body)
      const { messages } = JSON.parse(input.body) as {
        messages: readonly { role: string; content: unknown }[]
      }
      systems.push(
        messages
          .filter(message => message.role === 'system')
          .map(message => JSON.stringify(message.content))
          .join('\n'),
      )
      return plannedModel(input)
    },
  }
}

export type Ask = (...steps: readonly (readonly PlannedCall[])[]) => Promise<string>

/** Asks once, then makes the calls Tools names while the call is not over, until it has ended; the answer it ended with. */
export async function endedCall(ask: Ask, call: PlannedCall, withinMs = 120_000): Promise<string> {
  const until = Date.now() + withinMs
  let said = await ask([call])
  for (let next = nextCallOf(said); next !== undefined; next = nextCallOf(said)) {
    if (Date.now() > until) throw new Error(`still pending after ${withinMs} ms: ${said}`)
    await pause(100)
    said = await ask([{ tool: 'Tools', arguments: next }])
  }
  return said
}

/** What a tool answered as JSON: after `done <tool>`, from the first opening bracket to the last closing one. */
export function doneJson(said: string, tool: string, open: '{' | '['): unknown {
  const at = said.indexOf(`done ${tool}`)
  if (at < 0) throw new Error(`${tool} did not answer done: ${said.slice(0, 4_000)}`)
  const text = said.slice(at)
  return JSON.parse(text.slice(text.indexOf(open), text.lastIndexOf(open === '{' ? '}' : ']') + 1))
}

type Body = (ask: Ask, tree: ReleaseTree, project: string, session: string) => Promise<void>

/** One coding session in a fresh workspace on the release tree; `ask` sends it one plan and gives the tool results. */
export async function inWorkspace(
  body: Body,
  options: Partial<ReleaseTreeOptions> = {},
): Promise<void> {
  expect(await workspaceExit(body, options)).toBe(0)
}

/** The same, giving the exit code of the server for a case whose subject is not how the server stops. */
export async function workspaceExit(
  body: Body,
  options: Partial<ReleaseTreeOptions> = {},
): Promise<number | undefined> {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'self-extension-')))
  return onReleaseTree(
    { script: plannedModel, permission: 'bypass-permissions', ...options },
    async tree => {
      const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
      const at = ['--workspace', String(workspace), '--instance', String(instance)]
      const created = await cliOk(tree, ['create-session', '--definition', 'coding', ...at])
      const session = String(created.body['session'])
      const send = planner(tree)
      await body((...steps) => send(session, ...steps), tree, project, session)
    },
  )
}

/** A tool that counts words, as an agent would write it: tool.json and the script beside it. */
export const WORDCOUNT = {
  name: 'wordcount',
  summary: 'Count the words of a text. Returns the number.',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string', description: 'The text to count.' } },
    required: ['text'],
  },
  run: { program: 'python3', script: 'count.py' },
  effect: 'read',
}
export const COUNT_PY = 'import json, sys\nprint(len(json.load(sys.stdin)["text"].split()))\n'
