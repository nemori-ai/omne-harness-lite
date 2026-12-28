import type {
  FileInformation,
  FileSearchHit,
  FileSearchPosition,
} from '@omne-harness/execution-environment-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import type { WorkingDirectory } from './files-paths.ts'

type Files = FilesAuthorEnvironment['files']
type Flavor = WorkingDirectory['flavor']

/** Lines that name a path as links, imports and other paths do. `isWhole`: every file that may hold one was read. */
export type OldNames =
  | Readonly<{ kind: 'looked'; lines: readonly NamedAt[]; isWhole: boolean }>
  | Readonly<{ kind: 'not-looked' }>
export type NamedAt = Readonly<{ path: string; line: number; text: string }>

const NOT_ENTERED = ['.git', 'node_modules']
const MOST_LINES = 200
const MOST_PARTS = 5
const LINKS_OPEN = String.raw`(?:[/\\]|\[\[)`
const LINKS_CLOSE = String.raw`(?:["'\x60)>\]|#^?\\]|$)`
const SCRIPTS = /^\.[cm]?[jt]sx?$/u

const inPattern = (text: string): string => text.replace(/[\\^$.|?*+()[\]{}]/gu, String.raw`\$&`)
const startsAsWord = (name: string): boolean => /^[A-Za-z0-9_]/u.test(name)

/** A name as it may be written: as it is, or as an address writes it. */
function spellings(name: string): readonly string[] {
  const forms = new Set([name.normalize('NFC'), name.normalize('NFD'), name])
  const written = [...forms].flatMap(form => [
    inPattern(form),
    `(?i:${inPattern(encodeURI(form))})`,
    `(?i:${inPattern(encodeURIComponent(form))})`,
  ])
  return [...new Set(written)]
}

const anyOf = (texts: readonly string[]): string => `(?:${texts.join('|')})`

type Named = Readonly<{ stem: string; ending: string }>
function namedIn(flavor: Flavor, path: string, type: FileInformation['type']): Named {
  const name = flavor.basename(path)
  const ending = type === 'directory' ? '' : flavor.extname(name)
  return { stem: name.slice(0, name.length - ending.length), ending }
}

function sieveFor({ stem, ending }: Named, type: FileInformation['type']): string {
  const before = startsAsWord(stem) ? String.raw`(?:^|[^A-Za-z0-9_.\-])` : ''
  if (type === 'directory') return `${before}${anyOf(spellings(stem))}[/\\\\]`
  const after = String.raw`(?:$|[^A-Za-z0-9_.]|\.(?:$|[^A-Za-z0-9]))`
  const whole = `${before}${anyOf(spellings(`${stem}${ending}`))}${after}`
  const linked = `${LINKS_OPEN}${anyOf(spellings(stem))}(?:\\.[A-Za-z0-9]{1,5})?${LINKS_CLOSE}`
  return ending === '' ? whole : anyOf([whole, linked])
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const TOKEN = String.raw`[^\s"'\x60(<>\[\]|]*`
type Mention = Readonly<{ written: string; isByName: boolean }>

/** Each path of the line that ends in the name, as far as it is written without a space before it. */
function mentionsIn(line: string, { stem, ending }: Named, isDirectory: boolean) {
  const whole = anyOf(spellings(`${stem}${ending}`))
  const bare = `${anyOf(spellings(stem))}(?:\\.[A-Za-z0-9]{1,5})?(?=${LINKS_CLOSE})`
  const name = isDirectory ? String.raw`${whole}(?=[/\\])` : `(?:${whole}|${bare})`
  return [...line.matchAll(new RegExp(`(${TOKEN})(${name})`, 'gu'))].flatMap(
    ({ index, 1: led = '', 2: named = '' }): readonly Mention[] => {
      const isByName = !isDirectory && led === '' && line.slice(0, index).endsWith('[[')
      return [{ written: decoded(`${led}${named}`).normalize('NFC'), isByName }]
    },
  )
}

type Place = Readonly<{ root: string; old: string; isSameName: boolean; flavor: Flavor }>

/** The same path, also where its ending is left out or is that of what it compiles to. */
function endsAlike(flavor: Flavor, written: string, path: string): boolean {
  const [ending, own] = [flavor.extname(written), flavor.extname(path)]
  const isScript = SCRIPTS.test(ending) && SCRIPTS.test(own)
  const tail = isScript ? written.slice(0, written.length - ending.length) : written
  return path.endsWith(written) || path.slice(0, path.length - own.length).endsWith(tail)
}
const isSameFile = (flavor: Flavor, written: string, path: string): boolean =>
  endsAlike(flavor, written, path) && flavor.dirname(written) === flavor.dirname(path)

/** `may`: by how the path ends only, unless another file stands where it leads to. */
function meantBy({ written, isByName }: Mention, from: string, place: Place): 'yes' | 'may' | 'no' {
  const { root, old, isSameName, flavor } = place
  const leadsTo = (start: string) => isSameFile(flavor, flavor.resolve(start, written), old)
  if (isByName) return isSameName ? 'no' : 'may'
  if (leadsTo(flavor.dirname(from))) return 'yes'
  if (leadsTo(root)) return 'may'
  const path = written.replace(/^[@~]?[/\\]/u, '')
  if (isSameName && !/[/\\]/u.test(path)) return 'no'
  const below = flavor.relative(root, old)
  return endsAlike(flavor, path, below) || path.endsWith(`/${below}`) ? 'may' : 'no'
}

type SearchAsked = Omit<Parameters<Files['search']>[0], 'limit' | 'after'>

/** One search ends at so many files or so long; each goes on where the one before it stopped. */
async function searchedThrough(files: Files, asked: SearchAsked) {
  const hits: FileSearchHit[] = []
  let after: FileSearchPosition | undefined
  for (let part = 0; part < MOST_PARTS && hits.length < MOST_LINES; part += 1) {
    const from = after === undefined ? {} : { after }
    const searched = await files.search({ ...asked, ...from, limit: MOST_LINES - hits.length })
    if (searched.kind !== 'done') return part === 0 ? null : { hits, isWhole: false }
    hits.push(...searched.value.hits)
    const { end } = searched.value
    if (end.kind === 'complete') return { hits, isWhole: true }
    after = end.after
  }
  return { hits, isWhole: false }
}

/** Looks before the move, so that its receipt waits for nothing once it is made. */
export async function oldNamesOf(
  files: Files,
  asked: Readonly<{ path: string; target: string; directory: WorkingDirectory | undefined }>,
): Promise<OldNames | null> {
  const { directory } = asked
  const flavor = directory?.flavor
  if (flavor === undefined) return null
  const [old, next] = [asked.path, asked.target].map(path =>
    flavor.resolve(directory!.path, path).normalize('NFC'),
  ) as [string, string]
  const found = await files.stat({ path: flavor.resolve(directory!.path, asked.path) })
  if (found.kind !== 'done') return null
  const { type } = found.value
  const below = flavor.relative(directory!.path, old)
  const isBelow = !flavor.isAbsolute(below) && !/^\.\.(?:[/\\]|$)/u.test(below)
  const root = isBelow ? directory!.path : flavor.dirname(old)
  const named = namedIn(flavor, old, type)
  const isDirectory = type === 'directory'
  const searched = await searchedThrough(files, {
    path: root,
    pattern: { by: 'regex', regex: sieveFor(named, type) },
    recursive: true,
    excludeDirectories: NOT_ENTERED,
    ignoreFiles: ['.gitignore'],
  })
  if (searched === null) return { kind: 'not-looked' }
  const place = { root, old, isSameName: flavor.basename(old) === flavor.basename(next), flavor }
  const stood = new Map<string, Promise<boolean>>()
  const isAnother = (path: string): Promise<boolean> => {
    if (path === old) return Promise.resolve(false)
    const known = stood.get(path) ?? files.stat({ path }).then(({ kind }) => kind === 'done')
    stood.set(path, known)
    return known
  }
  const isMeant = async (mention: Mention, from: string): Promise<boolean> => {
    const meant = meantBy(mention, from, place)
    if (meant !== 'may') return meant === 'yes'
    return !(await isAnother(flavor.resolve(flavor.dirname(from), mention.written)))
  }
  const lines: NamedAt[] = []
  for (const { path, line } of searched.hits) {
    if (line === undefined) continue
    const from = flavor.resolve(root, path).normalize('NFC')
    const mentions = mentionsIn(line.excerpt, named, isDirectory)
    const meant = await Promise.all(mentions.map(mention => isMeant(mention, from)))
    if (!meant.includes(true)) continue
    const isMoved = from === old || from.startsWith(`${old}${flavor.sep}`)
    const now = isMoved ? `${next}${from.slice(old.length)}` : from
    lines.push({
      path: isBelow ? flavor.relative(root, now) : now,
      line: line.number,
      text: line.excerpt,
    })
  }
  return { kind: 'looked', lines, isWhole: searched.isWhole }
}

const MOST_SHOWN = 20

export function oldNamesText(names: OldNames | null): string {
  if (names === null) return ''
  if (names.kind === 'not-looked')
    return '\n[whether the old name is still written in other files could not be looked for]'
  const { lines, isWhole } = names
  const rows = lines.slice(0, MOST_SHOWN)
  const shown = rows.map(({ path, line, text }) => `\n${JSON.stringify(path)}:${line}: ${text}`)
  const count = lines.length === 1 ? '1 line' : `${lines.length} lines`
  const said =
    lines.length === 0 ? '' : `\nThe old name is still written in ${count}:${shown.join('')}`
  const more = lines.length > rows.length ? `\n[${lines.length - rows.length} more lines]` : ''
  return `${said}${more}${isWhole ? '' : '\n[not every file was looked through for the old name]'}`
}

export function oldNamesBrief(names: OldNames | null): string | undefined {
  if (names?.kind !== 'looked' || names.lines.length === 0) return undefined
  return `还有 ${names.lines.length} 处写着旧名字${names.isWhole ? '' : '，没找完'}`
}

export const oldNamesData = (names: OldNames | null) =>
  names?.kind === 'looked'
    ? { still_named: names.lines, looked: names.isWhole ? 'whole' : 'part' }
    : { still_named: [], looked: 'none' }
