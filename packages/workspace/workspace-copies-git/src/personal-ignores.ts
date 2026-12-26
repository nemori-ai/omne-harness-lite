import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { PrivateRepository } from './private-repository.ts'

/** Where the person whose git it is keeps what is theirs: the home, and the directory of settings when it is another. */
export type PersonalPlaces = Readonly<{ home: string; settingsDirectory?: string }>

/** No list, or one git would not read either, is none. One that only cannot be read now is not: without it, what is ignored would come in. */
const NONE = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM', 'ELOOP'])
const textIn = (file: string): Promise<string> =>
  readFile(file, 'utf8').catch(error => {
    if (NONE.has(error.code)) return ''
    throw error
  })

/** The one setting asked for by its name, as git itself finds it; none is read for how git behaves here. */
async function personalList(
  repository: PrivateRepository,
  directory: string,
  { home, settingsDirectory = join(home, '.config') }: PersonalPlaces,
): Promise<string> {
  const variables = { HOME: home, XDG_CONFIG_HOME: settingsDirectory, GIT_CONFIG_GLOBAL: undefined }
  const args = ['config', '--type=path', '--get', 'core.excludesFile']
  // Settings it cannot make out end it with a code, and the person is without them everywhere.
  const run = await repository.askTheirs(directory, args, { variables })
  const written = run.code === 0 ? run.stdout.toString('utf8').replace(/\n$/u, '') : ''
  return textIn(
    written === '' ? join(settingsDirectory, 'git', 'ignore') : resolve(directory, written),
  )
}

/** Git takes one such file, and there are two: the one of the repository comes last, for it has the last word. */
export async function ignoresOf(
  repository: PrivateRepository,
  directory: string,
  person: PersonalPlaces | null,
): Promise<string> {
  const args = ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']
  const said = (await repository.theirs(directory, args)).stdout.toString('utf8')
  const excludes = said.replace(/\n$/u, '')
  const theirs = person === null ? '' : await personalList(repository, directory, person)
  return `${theirs}\n${await textIn(excludes)}`
}
