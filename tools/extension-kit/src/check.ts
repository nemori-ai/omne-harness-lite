import { basename } from 'node:path'
import { judgePackageContent, readBodyText, bodyMisfit } from '@omne-harness/assets'
import type { PackageRejection } from '@omne-harness/assets'
import { heldOf } from '@omne-harness/cli'
import { misfitText } from '@omne-harness/shape'
import { filesUnder, packageOf } from './package-files.ts'
import type { Offline } from './snapshot.ts'

/** `unsure` is an answer of its own: what cannot be judged without a running omne is never told as taken. */
export type Verdict = Readonly<{ kind: 'taken' | 'refused' | 'unsure'; text: string }>

type Asked = Readonly<{ category: string; name: string }>

const BODY_LIMITS = {
  maxBytes: 4 * 1024 * 1024,
  maxDepth: 64,
  maxItems: 65_536,
  maxMembers: 65_536,
  maxStringLength: 4 * 1024 * 1024,
  maxNumberLength: 64,
}
const refused = (text: string): Verdict => ({ kind: 'refused', text })
const ONLINE = 'Ask the omne it is for: omne ext impact.'

const said = (rejection: PackageRejection): string =>
  'reason' in rejection
    ? rejection.reason
    : rejection.kind === 'limit-exceeded'
      ? `it is over the limit of ${rejection.limit}`
      : rejection.kind

/** What a directory is a package of, as the command line tells it; one whose manifest cannot be read is judged all the same, to say why. */
function toldBy(files: ReadonlyMap<string, Uint8Array>, directory: string): Asked | undefined {
  const text = (path: string) => {
    const bytes = files.get(path)
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes)
  }
  const manifest = text('plugin.json')
  const skill = text('SKILL.md')
  const held = heldOf({
    ...(manifest !== undefined && { manifest }),
    ...(skill !== undefined && { skill }),
  })
  if (held !== undefined) return held
  const category = manifest !== undefined ? 'plugin' : skill !== undefined ? 'skill' : undefined
  return category && { category, name: basename(directory) }
}

const WRONG = /^\s*! /u
const ABSENT = /\bis not a point (?:now|here)\b/u

/** The answer of the impact question, read for its lines: a wrong one refuses, but a point this snapshot lacks may be there on the omne it is for. */
function readImpact(text: string): Verdict {
  const wrong = text.split('\n').filter(line => WRONG.test(line))
  if (wrong.length === 0) return { kind: 'taken', text }
  return { kind: wrong.every(line => ABSENT.test(line)) ? 'unsure' : 'refused', text }
}

function judgedBy(offline: Offline, { category }: Asked) {
  const contract = offline.categories.view.lookup(category, null)
  if (contract !== undefined) return contract
  const known = offline.categories.view.list(null).map(each => each.category)
  return `there is no category ${category}. Categories: ${known.join(', ')}.`
}

const unsureOf = ({ category, name }: Asked, why: string): Verdict => ({
  kind: 'unsure',
  text: `${category}:${name}: ${why} ${ONLINE}`,
})

const takenBy = ({ category, name }: Asked): Verdict => ({
  kind: 'taken',
  text: `${category}:${name}: the rules of the category ${category} take it.`,
})

export async function checkDirectory(
  offline: Offline,
  directory: string,
  named?: Asked,
): Promise<Verdict> {
  const files = await filesUnder(directory)
  if (typeof files === 'string') return refused(files)
  const asked = named ?? toldBy(new Map(files.map(each => [each.path, each.bytes])), directory)
  if (asked === undefined)
    return refused(
      `${directory} has no plugin.json and no SKILL.md: say what it is with --as <category>:<name>.`,
    )
  const contract = judgedBy(offline, asked)
  if (typeof contract === 'string') return refused(contract)
  const { category, name } = asked
  const pkg = packageOf(files)
  if (!offline.categories.carried.has(category))
    return unsureOf(asked, `the rules of the category ${category} are not in this kit.`)
  const judged = await judgePackageContent(contract, pkg, name)
  if (!('ok' in judged)) return refused(`${category}:${name}: ${said(judged.failure)}`)
  if (category !== 'plugin' && category !== 'skin') return takenBy(asked)
  const answer = await offline.extensions('impact', { category, name, dir: '.' }, pkg)
  if ('ok' in answer) return readImpact(answer.ok)
  return unsureOf(asked, 'what it would change cannot be told here.')
}

export async function checkBody(offline: Offline, asked: Asked, text: string): Promise<Verdict> {
  const contract = judgedBy(offline, asked)
  if (typeof contract === 'string') return refused(contract)
  const { category, name } = asked
  if (contract.layout !== undefined)
    return refused(`a ${category} is made from a directory: give the directory`)
  const read = readBodyText(text, BODY_LIMITS)
  if (read.kind !== 'ok') return refused(`${category}:${name}: the body is not JSON (${read.kind})`)
  const unfit = bodyMisfit(contract, read.value)
  if (unfit !== null) return refused(`${category}:${name}: ${misfitText(unfit)}`)
  if (!offline.categories.carried.has(category))
    return unsureOf(
      asked,
      `its shape is right; the other rules of ${category} are not in this kit.`,
    )
  const judged = await contract.judge(read.value, { capabilityName: name })
  return judged.ok ? takenBy(asked) : refused(`${category}:${name}: ${judged.rejected}`)
}
