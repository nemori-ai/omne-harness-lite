// @module-tag slow
// Starts the release tree: a person changes the files an agent works on while it works, as it ends and while it rests.
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { savedClients, sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { userMessageId } from '@omne-harness/session-protocol'
import {
  answerWith,
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { registered, run, sessionIn } from '../../support/workspace-guidance.ts'
import { treeOf } from '../media-intake/support.ts'

const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`

function shopOf(files: Readonly<Record<string, string>>): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'others-changed-'))), 'shop')
  onTestFinished(() => rmSync(join(root, '..'), { recursive: true, force: true }))
  mkdirSync(root)
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content)
  return root
}

const files = (command: string, params: object) => ({
  tool: 'Files',
  arguments: { command, intent: command, params },
})

/** A person saves a file of an instance the way the app does. */
function personIn(
  tree: ReleaseTree,
  [, workspace = '', , instance = '']: readonly string[],
  root: string,
) {
  const client = savedClients(tree.port, tree.home).workspace
  const at = { tenant: tenantOf(savedTenant(tree.home)), workspace, instance }
  let saves = 0
  return async (path: string, content: string) => {
    const over = sha(readFileSync(join(root, path), 'utf8'))
    const written = await client['write-file']({
      ...at,
      path,
      operation: { id: `save-${(saves += 1)}`, atMs: Date.now() },
      write: {
        kind: 'put',
        content: { kind: 'whole', bytes: new TextEncoder().encode(content) },
        over,
      },
    })
    expect(written).toMatchObject({ outcome: 'succeeded' })
  }
}

type Step = Readonly<{ calls?: readonly ReturnType<typeof files>[]; during?: () => Promise<void> }>

/** The model of a test: one step after another, and what happens elsewhere while it writes each. */
function modelOf(steps: readonly Step[]) {
  const requests: string[] = []
  /** What each request takes for the words of a person. */
  const people: string[] = []
  return {
    requests,
    people,
    script: async (request: { asked: Asked }) => {
      const at = requests.length
      requests.push(request.asked.transcript)
      people.push(...request.asked.by('person').map(({ text }) => text))
      const { calls = [], during } = steps[at] ?? {}
      await during?.()
      return answerWith(
        request.asked,
        calls.map((call, n): ScriptedToolCall => ({
          id: `call_${at}_${n}`,
          tool: call.tool,
          arguments: JSON.stringify(call.arguments),
        })),
      )
    },
  }
}
const HEAD = 'were changed by others since'
const timesIn = (text: string, what: string): number => text.split(what).length - 1

it(
  'a line a person saves while the agent works is told before its next step, one saved as it writes its last answer makes it go on, and one saved while it rests comes with the next round; each once',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = shopOf({ 'cart.ts': 'a\nb\nc\n', 'other.ts': 'x\n' })
    let save: ReturnType<typeof personIn> | undefined
    const { requests, people, script } = modelOf([
      {
        calls: [files('read', { path: 'cart.ts' })],
        during: () => save!('cart.ts', 'a\nbefore\nc\n'),
      },
      {
        calls: [files('info', { path: 'cart.ts' })],
        during: () => save!('cart.ts', 'a\nfirst\nc\n'),
      },
      { during: () => save!('cart.ts', 'a\nfirst\nlast\n') },
      {},
      {},
      {},
    ])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const selected = await registered(tree, root)
      save = personIn(tree, selected, root)
      const session = await sessionIn(tree, selected)
      const history = await run(tree, session)
      expect(requests).toHaveLength(4)
      expect(requests.map(request => timesIn(request, HEAD))).toEqual([0, 0, 1, 2])
      expect(requests[2]).toContain('cart.ts, changed by the person you work for: line 2:')
      expect(requests[2]).toContain('+ first')
      expect(requests[3]).toContain('+ last')
      const ends = history.filter(({ kind }) => kind === 'run.terminal')
      expect(ends).toHaveLength(1)

      await save('cart.ts', 'at rest\nfirst\nlast\n')
      await save('other.ts', 'not touched\n')
      const before = await tree.work(session)
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const after = await tree.work(session)
      if ('failure' in before || 'failure' in after) throw new Error('work')
      expect(after.ok.revision).toBe(before.ok.revision)
      expect(requests).toHaveLength(4)

      await run(tree, session, 2)
      expect(requests).toHaveLength(5)
      expect(timesIn(requests[4]!, HEAD)).toBe(3)
      expect(requests[4]).toContain('+ at rest')
      expect(requests[4]).not.toContain('other.ts')
      await run(tree, session, 3)
      expect(timesIn(requests[5]!, HEAD)).toBe(3)
      expect(people.filter(text => text.includes(HEAD))).toEqual([])
    })
  },
)

/** A person sends words with some lines of a file they selected. */
async function pointsAt(
  tree: ReleaseTree,
  session: string,
  [, workspace = '', , instance = '']: readonly string[],
  path: string,
  selected: string,
) {
  const visibility = { toHuman: true, toModel: true }
  const sent = await tree.clients.session['send-input']({
    tenant: tenantOf(savedTenant(tree.home)),
    session: sessionRef(session),
    acceptId: 'accept-shown',
    inputId: 'shown',
    message: treeOf({
      id: await userMessageId('shown'),
      role: 'user',
      blocks: [{ kind: 'text', id: 'b1', visibility, text: 'What is this?' }],
    }),
    mentions: [
      {
        source: 'workspace',
        identity: JSON.stringify(['workspace', workspace, instance, path]),
        version: null,
        shown: path,
        by: 'person',
        at: null,
        drafted: false,
        lines: { from: 2, to: 2 },
        quote: { text: selected, drafted: false },
      },
    ],
  } as unknown as Parameters<ReleaseTree['clients']['session']['send-input']>[0])
  expect(sent).toMatchObject({ outcome: 'succeeded' })
}

it(
  'words of a file a person sent along count as read: that others changed it since is told once, though the agent never opened it',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = shopOf({ 'cart.ts': 'a\nb\nc\n', 'other.ts': 'x\n' })
    let save: ReturnType<typeof personIn> | undefined
    const { requests, script } = modelOf([
      {
        calls: [files('info', { path: 'other.ts' })],
        during: () => save!('cart.ts', 'a\nbefore\nc\n'),
      },
      { calls: [files('info', { path: 'other.ts' })] },
      {},
    ])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const selected = await registered(tree, root)
      save = personIn(tree, selected, root)
      const session = await sessionIn(tree, selected)
      await pointsAt(tree, session, selected, 'cart.ts', 'b')
      await pollUntil(
        'the run ends',
        () => historyOf(tree, session),
        entries => entries.some(({ kind }) => kind === 'run.terminal'),
      )
      expect(requests[0]).toContain('选中的原文')
      expect(requests.map(request => timesIn(request, HEAD))).toEqual([0, 1, 1])
      expect(requests[1]).toContain('cart.ts, changed by the person you work for: line 2:')
      expect(requests[1]).toContain('+ before')
    })
  },
)
