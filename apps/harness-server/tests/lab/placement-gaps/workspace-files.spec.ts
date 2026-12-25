// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bodyOf } from '../../r9/support.ts'
import {
  place,
  roundOf,
  startLabDaemon,
  stopped,
  type LabDaemon,
  type Placement,
} from '../../support/lab-placement.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { pollUntil } from '../../support/release-tree.ts'
import { watchedFiles } from '../../support/watched-files.ts'
import { setSessionMode } from './a-support.ts'

const WORDS = 'write the note'
const SCRIPT = {
  steps: [
    {
      when: { has: [WORDS], lacks: ['call_note'] },
      call: [
        {
          id: 'call_note',
          tool: 'Files',
          arguments: {
            command: 'write',
            params: { path: 'note.txt', text: 'from the agent', mode: 'create' },
          },
        },
      ],
    },
    { when: { has: [WORDS, 'call_note'] }, say: 'written' },
  ],
}

describe('files of a workspace changed in another worker process', () => {
  let lab: LabDaemon | undefined
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-workspace-files', script: SCRIPT })
  }, 240_000)
  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), stopped(lab)).toBe(0)
  }, 60_000)

  it.each(['together', 'apart'] as const)(
    'are told to an observer when a call settles, and when another tenant commits to the workspaces: %s',
    { tags: ['slow'], timeout: 240_000 },
    async (placement: Placement) => {
      const world = await place(lab!, placement, 'files')
      const root = join(lab!.root, `shop-${placement}`)
      mkdirSync(root)
      writeFileSync(join(root, 'README.md'), '# shop\n')
      const made = bodyOf(await world.omne(['workspace', 'register', root]))
      const [workspace, instance] = [String(made['workspace']), String(made['instance'])]
      const at = { tenant: tenantOf(world.tenant), workspace, instance }
      const session = String(
        bodyOf(
          await world.omne(
            [
              'create-session',
              '--definition',
              'coding',
              '--workspace',
              workspace,
              '--instance',
              instance,
            ],
            1,
          ),
        )['session'],
      )
      await setSessionMode(world, session, 'bypass-permissions')
      const client = world.clients().workspace
      // Read at each frame and never between: the start of a turn commits too, before anything is written.
      const seen: string[] = []
      const watch = watchedFiles(client, at, async () => {
        const looked = await client['look-at-file']({ ...at, path: 'note.txt' })
        seen.push(looked.outcome)
      })
      await watch.after(0, 'the opening')
      await roundOf(world, session, WORDS)
      await pollUntil(
        'the note to be read at a frame',
        async () => seen,
        reads => reads.at(-1) === 'succeeded',
      )
      expect(seen[0]).toBe('not-found')

      const other = await place(lab!, placement === 'apart' ? 'together' : 'apart', 'neighbour')
      const heard = await watch.quiet()
      const elsewhere = join(lab!.root, `neighbour-${placement}`)
      mkdirSync(elsewhere)
      const committed = await other.omne(['workspace', 'register', elsewhere])
      expect(committed.status, committed.stderr).toBe(0)
      await watch.after(heard, 'the commit of another tenant in another process')
    },
  )
})
