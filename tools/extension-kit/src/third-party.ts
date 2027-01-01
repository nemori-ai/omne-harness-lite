import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Metafile } from 'esbuild'

const PACKAGE = /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/u
const LICENCE = /^(?:licen[cs]e|notice)(?:[.-].*)?$/iu

/** The packages of others whose code is in what was built, each with the licence texts it came with. One that came with none may not be given on. */
export function licencesOf({ outputs }: Metafile, from: string): string {
  const packages = new Set(
    Object.values(outputs).flatMap(({ inputs }) =>
      Object.entries(inputs).flatMap(([path, { bytesInOutput }]) =>
        bytesInOutput === 0 ? [] : (PACKAGE.exec(path) ?? []),
      ),
    ),
  )
  const told = [...packages].map(path => {
    const home = join(from, path)
    const { name, version } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as {
      name: string
      version: string
    }
    const texts = readdirSync(home).filter(file => LICENCE.test(file))
    if (texts.length === 0) throw new Error(`${name} ${version} came with no licence text`)
    return [
      `${name} ${version}`,
      ...texts.map(file => readFileSync(join(home, file), 'utf8').trim()),
    ]
  })
  const line = '-'.repeat(72)
  return `${told
    .toSorted(([left = ''], [right = '']) => (left < right ? -1 : 1))
    .map(parts => parts.join('\n\n'))
    .join(`\n\n${line}\n\n`)}\n`
}
