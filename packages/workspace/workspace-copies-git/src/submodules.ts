import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { partsOf, type Entry } from './index-entries.ts'
import { isThere, type PrivateRepository } from './private-repository.ts'

/** An agent may have written the settings there: git fetches nothing by them, for that runs what they name. */
const NO_FETCH = { GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1' }

/** Its files are compared by the private repository, as its own settings may name programs to read them with. */
async function isAsItsCommitSays(
  repository: PrivateRepository,
  at: string,
  commit: string,
): Promise<boolean> {
  const ask = (...args: string[]) => repository.askTheirs(at, args, { variables: NO_FETCH })
  const [own, staged, place] = await Promise.all([
    ask('rev-list', '--max-count=1', '--all', 'HEAD', '--not', commit, '--remotes'),
    ask('diff-index', '--cached', '--quiet', commit),
    ask('rev-parse', '--path-format=absolute', '--git-path', 'index'),
  ])
  if ([own, staged, place].some(({ code }) => code !== 0) || own.stdout.length > 0) return false
  return repository.scratch(async index => {
    await copyFile(place.stdout.toString('utf8').replace(/\n$/u, ''), index)
    const args = ['ls-files', '--modified', '--deleted', '--others', '--exclude-standard']
    return (await repository.git(args, { index, worksOn: at })).stdout.length === 0
  })
}

/** Those with something in them that may be nowhere else. One that is not checked out has nothing. */
export async function changedAmong(
  repository: PrivateRepository,
  directory: string,
  submodules: readonly Entry[],
): Promise<readonly string[]> {
  const found: string[] = []
  for (const { path, state } of submodules) {
    const at = join(directory, path)
    if (!(await isThere(join(at, '.git')))) continue
    const isAsSaid = await isAsItsCommitSays(repository, at, partsOf(state).object).catch(
      () => false,
    )
    if (!isAsSaid) found.push(path)
  }
  return found
}
