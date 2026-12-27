// @module-tag slow
import { readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { done, git, put } from './repositories.ts'
import { scratch } from './scratch.ts'

const FILES = ['notes.txt', 'build/out.js'] as const
const RULES: Readonly<Record<string, string>> = {
  'notes.txt': 'notes.txt',
  'build/out.js': 'build/',
}

const steps = fc.array(
  fc.record({
    act: fc.constantFrom(
      'write',
      'write',
      'delete',
      'ignore',
      'ignore',
      'stop ignoring',
      'ignore here alone',
      'track',
      'stop tracking',
      'lose the index',
      'break the index',
    ),
    file: fc.constantFrom(...FILES),
  }),
  { minLength: 5, maxLength: 9, size: 'max' },
)

/** One store that was there all along, and one that never saw the directory before. */
it.each(['working-copy', 'plain'] as const)(
  'a checkpoint of a %s is told by what is there, what is ignored and what is tracked, and by nothing before',
  async as => {
    await fc.assert(
      fc.asyncProperty(steps, async taken => {
        const place = await scratch()
        try {
          const source = join(place.base, 'shop')
          await put(source, { 'README.md': 'x\n' })
          await git(source, 'init', '--quiet')
          await git(source, 'add', '-A')
          await git(source, 'commit', '--quiet', '-m', 'x')
          if (as === 'plain') await rm(join(source, '.git'), { recursive: true })
          const storeAt = (name: string) =>
            createGitCheckpoints({
              person: null,
              scratchDirectory: join(place.base, 'merging'),
              repositoriesDirectory: join(place.base, name),
              copiesDirectory: join(place.base, 'copies'),
            }).checkpointsOf('shop')
          const known = storeAt('known')
          const record = (store: typeof known) => store.record({ directory: source, as, line: 'x' })
          const ignored = new Set<string>()
          const alone = new Set<string>()
          const indexes = async () => {
            const kept = join(place.base, 'known')
            const names = await readdir(kept).catch(() => [])
            const store = names.find(name => name !== 'home')
            const at = store && join(kept, store, 'indexes')
            return at ? (await readdir(at).catch(() => [])).map(name => join(at, name)) : []
          }
          let writes = 0
          for (const { act, file } of taken) {
            if (act === 'write') await put(source, { [file]: `${(writes += 1)}\n` })
            else if (act === 'delete') await rm(join(source, file), { force: true })
            else if (act === 'ignore' || act === 'stop ignoring') {
              if (act === 'ignore') ignored.add(file)
              else ignored.delete(file)
              const rules = [...ignored].map(each => `${RULES[each]}\n`).join('')
              await put(source, { '.gitignore': rules })
            } else if (act === 'ignore here alone' && as === 'working-copy') {
              alone.add(file)
              const rules = [...alone].map(each => `${RULES[each]}\n`).join('')
              await put(source, { '.git/info/exclude': rules })
            } else if (act === 'track' && as === 'working-copy')
              await git(source, 'add', '-f', '--', file).catch(() => undefined)
            else if (act === 'stop tracking' && as === 'working-copy')
              await git(source, 'rm', '--quiet', '--cached', '--', file).catch(() => undefined)
            else if (act === 'lose the index') for (const each of await indexes()) await rm(each)
            else if (act === 'break the index')
              for (const each of await indexes()) await writeFile(each, 'broken')
            const fresh = done(await record(storeAt(`fresh-${(writes += 1)}`)))
            expect(done(await record(known)).checkpoint).toBe(fresh.checkpoint)
          }
        } finally {
          await place.clear()
        }
      }),
      { numRuns: 20 },
    )
  },
  400_000,
)
