// What the release-tree tests of a mail endpoint in a DRB share: a scripted model that makes the calls a person's words plan, the endpoint at a test peer with a DRB of its thread, the gate of the endpoint, and the calls themselves.
import { expect } from 'vitest'
import { historyOf, pollUntil, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import type { ModernPeer } from '../mcp/peer.ts'
import { drbCall, follow, plan, type PlannedCall } from '../../support/planned-model.ts'

export async function ran(tree: ReleaseTree, args: readonly string[]): Promise<string> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
  return done.stdout
}

/** A session of the general-purpose definition, and how to send it the calls of one round and read what the last of them gave back. */
export async function plannedSession(tree: ReleaseTree, at: readonly string[] = []) {
  const created = JSON.parse(
    await ran(tree, [
      'create-session',
      '--definition',
      'general-purpose',
      '--model',
      'anthropic/claude-sonnet-5.6',
      ...at,
    ]),
  ) as {
    body: { session: string }
  }
  const session = created.body.session
  let runs = 0
  const send = (calls: readonly PlannedCall[]) =>
    ran(tree, ['send-input', '--session', session, '--text', plan(calls)])
  const ended = async () => {
    runs += 1
    const entries = await pollUntil(
      `${String(runs)} runs end`,
      () => historyOf(tree, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
    )
    return toolResults(entries).at(-1) ?? ''
  }
  const step = async (...calls: readonly PlannedCall[]) => {
    await send(calls)
    return ended()
  }
  /** What a call came to: a slow one is first told as still on its way, and is read on as Tools says. */
  const settled = async (first: Promise<string>) => {
    let told = await first
    while (/^\{"state":"(?:pending|association-unknown)"/u.test(told)) told = await step(follow)
    return told
  }
  return { session, send, ended, step, settled }
}

/** The endpoint mail at the peer, and a session of the general-purpose definition that made and uses a DRB of its thread t-42. */
export async function mailInDrb(tree: ReleaseTree, peer: ModernPeer) {
  const data = '{"name":"mail","transport":"streamable-http","auth":"none"}'
  await ran(tree, ['asset', 'create', 'mcp:mail', '--data', data])
  await ran(tree, ['setting', 'set', 'mcp:mail', 'target', '--value', JSON.stringify(peer.target)])
  await ran(tree, ['setting', 'set', 'mcp:mail', 'program-calls', '--value', 'true'])
  await ran(tree, ['mcp', 'refresh', 'mail'])
  const { session, send, ended, step } = await plannedSession(tree)
  const made = await step(
    drbCall('create', {
      title: 'poster',
      purpose: 'ask Zhang San about the size',
      scope: '',
      members: [
        {
          ref: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
          role: { name: 'thread', purpose: 'the mail thread with Zhang San' },
        },
      ],
      request: 'make-poster',
      use: true,
    }),
  )
  expect(made).toMatch(/^done DRB create/u)
  return { session, step, send, ended }
}

/** Sets the tenant's value of the gate of an endpoint the tenant holds, as a person does in the settings. */
export async function setEndpointGate(
  tree: ReleaseTree,
  name: string,
  pick: 'deny' | 'ask' | 'auto',
) {
  const face = faceOf(tree)
  const { principal, tenant } = await loginAccess(tree)
  const owner = { kind: 'asset', category: 'mcp', name } as const
  const item = { principal, tenant, owner, item: 'invoke' }
  const before = await face.describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await face.set({
    ...item,
    operation: `${name}-gate-${pick}`,
    expectedRevision: before.item.revision,
    value: { kind: 'permission', pick },
  })
  expect(written).toMatchObject({ kind: 'written' })
}
export const setMailGate = (tree: ReleaseTree, pick: 'deny' | 'ask' | 'auto') =>
  setEndpointGate(tree, 'mail', pick)

export const sending = (request: string, thread?: string) =>
  drbCall('do', {
    operation: 'thread.send_reply',
    input: { text: 'Is the size right?', ...(thread === undefined ? {} : { thread }) },
    request,
  })
