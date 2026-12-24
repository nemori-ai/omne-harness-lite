// What the cases of a Code call in the background share: the workspace, the positions under a call, and a wait that says what it saw.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  historyOf,
  pollUntil,
  toolCallReferences,
  toolCalls,
  type ReleaseTree,
} from '../../support/release-tree.ts'

export const REMINDER = 'message.system_reminder'

// The program waits for a file the test writes after the Run ended, then calls one more tool.
export const AFTER_THE_RUN = [
  'await Shell.execute({ script: "while [ ! -f go ]; do sleep 0.1; done; echo waited" })',
  'const a = await Files.read({ path: "a.txt" })',
  'return { read: a.text }',
].join('\n')

export function workspace(tree: ReleaseTree): string {
  const directory = join(dirname(tree.storageRoot), 'workspace')
  mkdirSync(directory, { recursive: true })
  return directory
}

export type Child = Readonly<{ ordinal: number; tool: string; state: string }>

/** What `tool/v1` answers for the positions under one call. */
export async function childrenOf(tree: ReleaseTree, reference: string): Promise<readonly Child[]> {
  const response = await fetch(
    `http://127.0.0.1:${String(tree.port)}/api/tool/v1/list-call-children`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${savedLoginProof(tree.home)}`,
        'omne-message-id': `m-${Math.random().toString(36).slice(2)}`,
        'omne-contract-revision': '2',
      },
      body: JSON.stringify({ tenant: savedTenant(tree.home), reference, cursor: null }),
    },
  )
  return ((await response.json()) as { body?: { items?: Child[] } }).body?.items ?? []
}

export async function codeReference(tree: ReleaseTree): Promise<string> {
  const found = await pollUntil(
    'the call of Code',
    async () => toolCallReferences(tree.storageRoot, 'Code')[0],
    reference => reference !== undefined,
  )
  if (found === undefined) throw new Error('no call of Code in the ledger')
  return found
}

export const callsOf = (tree: ReleaseTree, tool: string) =>
  toolCalls(tree.storageRoot).filter(row => row.tool === tool)

export const runsEnded = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

/** Polls like pollUntil, and says what the program's calls and the server looked like when it gave up. */
export async function soon<T>(
  tree: ReleaseTree,
  what: string,
  read: () => T | Promise<T>,
  done: (value: T) => boolean,
  withinMs = 60_000,
): Promise<T> {
  const until = Date.now() + withinMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > until) {
      const calls = toolCalls(tree.storageRoot).map(row => [row.tool, row.phase, row.delivery])
      const server = tree.serverOutput().slice(-25).join('\n')
      throw new Error(
        `${what} did not happen.\ncalls: ${JSON.stringify(calls)}\nserver:\n${server}`,
      )
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}
