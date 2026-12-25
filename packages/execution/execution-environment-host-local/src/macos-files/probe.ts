import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderFacts } from '@omne-harness/execution-environment-contract'
import { createFlags, type HeldDirectory } from '../content-swap/held-directory.ts'
import { errorCode } from '../host-paths.ts'
import { filesHelper } from './helper-program.ts'
import { hold } from './held-directory.ts'
import { takeTurns } from './name-turns.ts'

const PROBE_MOST_MS = 10_000

async function changesNames(directory: HeldDirectory): Promise<boolean> {
  const turns = await takeTurns([{ parent: directory, tag: 'probe' }], PROBE_MOST_MS)
  if (turns === undefined) return false
  try {
    await (await directory.open('made', createFlags, 0o600)).close()
    await directory.moveOver('made', { parent: directory, name: 'moved' })
    await directory.remove('moved')
    return await directory.look('moved').then(
      () => false,
      error => errorCode(error) === 'ENOENT',
    )
  } finally {
    turns.release()
  }
}

/** Only what the helper did in a directory made for it counts. */
export async function probeMacosFilesPrerequisite(
  directory: string = tmpdir(),
): Promise<ProviderFacts['prerequisites']> {
  if ((await filesHelper()).kind !== 'ready') return 'unsatisfied'
  let made: string | undefined
  try {
    made = await mkdtemp(join(directory, 'omne-files-probe-'))
    const held = await hold(made, { followLast: true })
    try {
      return (await changesNames(held)) ? 'satisfied' : 'unknown'
    } finally {
      await held.close()
    }
  } catch {
    return 'unknown'
  } finally {
    if (made !== undefined) await rm(made, { recursive: true, force: true }).catch(() => undefined)
  }
}
