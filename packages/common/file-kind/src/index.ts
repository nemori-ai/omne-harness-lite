export type FileKind = Readonly<{ mediaType: string; text: boolean }>

type Row = Readonly<{
  mediaType: string
  text: boolean
  storable?: readonly string[]
  shownOnly?: readonly string[]
  label?: string
}>

const OFFICE = 'application/vnd.openxmlformats-officedocument'

const ROWS: readonly Row[] = [
  { mediaType: 'text/plain', text: true, storable: ['txt'], label: '文本' },
  { mediaType: 'text/markdown', text: true, storable: ['md', 'markdown'], label: 'Markdown 文本' },
  { mediaType: 'text/html', text: true, storable: ['html', 'htm'], label: '网页' },
  { mediaType: 'text/csv', text: true, storable: ['csv'], label: 'CSV 表格' },
  { mediaType: 'application/json', text: true, storable: ['json'], label: 'JSON 数据' },
  { mediaType: 'application/pdf', text: false, storable: ['pdf'], label: 'PDF 文档' },
  {
    mediaType: `${OFFICE}.wordprocessingml.document`,
    text: false,
    storable: ['docx'],
    label: 'Word 文档',
  },
  {
    mediaType: 'application/vnd.ms-word.document.macroenabled.12',
    text: false,
    storable: ['docm'],
    label: 'Word 文档',
  },
  {
    mediaType: `${OFFICE}.spreadsheetml.sheet`,
    text: false,
    storable: ['xlsx'],
    label: 'Excel 表格',
  },
  {
    mediaType: 'application/vnd.ms-excel.sheet.macroenabled.12',
    text: false,
    storable: ['xlsm'],
    label: 'Excel 表格',
  },
  {
    mediaType: `${OFFICE}.presentationml.presentation`,
    text: false,
    storable: ['pptx'],
    label: 'PowerPoint 演示文稿',
  },
  {
    mediaType: 'application/vnd.ms-powerpoint.presentation.macroenabled.12',
    text: false,
    storable: ['pptm'],
    label: 'PowerPoint 演示文稿',
  },
  { mediaType: 'image/png', text: false, storable: ['png'] },
  { mediaType: 'image/jpeg', text: false, storable: ['jpg', 'jpeg'] },
  { mediaType: 'image/webp', text: false, storable: ['webp'] },
  { mediaType: 'image/gif', text: false, storable: ['gif'] },
  { mediaType: 'image/svg+xml', text: true, shownOnly: ['svg'] },
  { mediaType: 'audio/wav', text: false, storable: ['wav'] },
  { mediaType: 'audio/mpeg', text: false, storable: ['mp3'] },
  { mediaType: 'video/mp4', text: false, storable: ['mp4'], shownOnly: ['m4v'] },
  { mediaType: 'video/quicktime', text: false, storable: ['mov'] },
  { mediaType: 'video/webm', text: false, storable: ['webm'] },
  { mediaType: 'text/vnd.mermaid', text: true, shownOnly: ['mermaid', 'mmd'] },
  { mediaType: 'application/yaml', text: true, shownOnly: ['yaml', 'yml'] },
  { mediaType: 'application/xml', text: true, shownOnly: ['xml'] },
  { mediaType: 'application/x-sh', text: true, shownOnly: ['sh'] },
  { mediaType: 'text/x-python', text: true, shownOnly: ['py'] },
  { mediaType: 'text/javascript', text: true, shownOnly: ['js', 'mjs'] },
  { mediaType: 'text/x-typescript', text: true, shownOnly: ['ts'] },
  { mediaType: 'text/css', text: true, shownOnly: ['css'] },
]

const KINDS: ReadonlyMap<string, FileKind> = new Map(
  ROWS.flatMap(({ mediaType, text, storable = [], shownOnly = [] }) => {
    const kind = Object.freeze({ mediaType, text })
    return [...storable, ...shownOnly].map(extension => [extension, kind] as const)
  }),
)
const STORED: ReadonlyMap<string, string> = new Map(
  ROWS.flatMap(({ mediaType, storable = [] }) =>
    storable.map(extension => [extension, mediaType] as const),
  ),
)
const LABELS: ReadonlyMap<string, string> = new Map(
  ROWS.flatMap(({ mediaType, label }) =>
    label === undefined ? [] : [[mediaType, label] as const],
  ),
)
const FAMILY_LABELS: ReadonlyMap<string, string> = new Map([
  ['image', '图片'],
  ['audio', '音频'],
  ['video', '视频'],
])

const baseOf = (path: string): string => path.split(/[\\/]/u).at(-1) ?? ''

export function extensionOf(path: string): string {
  const name = baseOf(path)
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

export const kindOf = (extension: string): FileKind | undefined => KINDS.get(extension)

/** None: a file of this extension is kept as bytes of no known type, whatever `kindOf` says of it. */
export const storedTypeOf = (extension: string): string | undefined => STORED.get(extension)

const known = (mediaType: string): string | undefined =>
  LABELS.get(mediaType) ??
  FAMILY_LABELS.get(mediaType.slice(0, mediaType.indexOf('/'))) ??
  (ROWS.some(row => row.mediaType === mediaType && row.text) ? '文本' : undefined)

/** What a person calls a file of this type, or of this name where the type tells nothing. */
export const labelOf = (mediaType: string, name = ''): string =>
  known(mediaType) ?? known(kindOf(extensionOf(name))?.mediaType ?? '') ?? '文件'

const LANGUAGE_OF_NAME: ReadonlyMap<string, string> = new Map([
  ['dockerfile', 'docker'],
  ['makefile', 'make'],
  ['gemfile', 'ruby'],
  ['rakefile', 'ruby'],
])
const LANGUAGE_OF_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['mmd', 'mermaid'],
  ['txt', ''],
  ['text', ''],
  ['log', ''],
])

export function languageOf(path: string): string {
  const extension = extensionOf(path)
  return (
    LANGUAGE_OF_NAME.get(baseOf(path).toLowerCase()) ??
    LANGUAGE_OF_EXTENSION.get(extension) ??
    extension
  )
}

/** Endings of code and text by name, beside those of the kinds above. What is not here may be text all the same. */
const TEXT_ENDINGS =
  'adoc apl asc asciidoc asn asn1 astro b bash bat bf bib bzl c c++ cc cfg cjs cl clj cljc ' +
  'cljs cljx cmake cmd cnf cob coffee conf cpp cpy cql cr cs css cts cxx cyp cypher d dart ' +
  'diff dockerignore dtd dyalog dyl dylan e ecl editorconfig edn el elm env erl ex exs f ' +
  'f77 f90 f95 factor feature fish for forth fs fsx fth fun gemspec gitattributes gitignore ' +
  'gitmodules go gql gradle graphql groovy gss h h++ handlebars hbs hcl hh hpp hs hx hxml ' +
  'hxx in ini ino intr j2 jade java jinja jinja2 jl js json5 jsonc jsonl jsonld jsx kdl ksh ' +
  'kt kts less liquid lisp lock log ls ltx lua m map mdx mjs mk ml mli mll mly mm mo mod ' +
  'mps mrc msc mscgen mscin msgenny mts nb ndjson nix npmrc nq nsh nsi nt nut nvmrc org oz ' +
  'p pas patch pgp php php3 php4 php5 php7 phtml pig pl plist pls pm po podspec pot pp ' +
  'prettierrc prisma pro properties proto ps1 psd1 psm1 pug pxd pxi py pyw pyx q r rake rb ' +
  'rq rs rst s sas sass sbt scala scm scss service sh sieve sig siv smackspec sml sparql ' +
  'spec sql srt ss st styl sum sv svelte svh swift tcl tex text textile tf tfvars toml ts ' +
  'tsv tsx ttcn ttcn3 ttcnpp ttl txt mbox mkd v vb vbs vhd vhdl vim vtl vtt vue wast wat webidl wl ' +
  'wls xml xq xqm xquery xqy xsd xsl xu xy yaml yml ys z80 zig zsh'

const TEXT_NAMES =
  'dockerfile makefile gemfile rakefile jenkinsfile justfile cmakelists.txt license readme build codeowners'

/** The files known to be text by name alone, with no other way to draw them: their endings, and their whole names. */
export const PLAIN_TEXT: Readonly<{ endings: readonly string[]; names: readonly string[] }> =
  Object.freeze({
    endings: Object.freeze(TEXT_ENDINGS.split(' ')),
    names: Object.freeze(TEXT_NAMES.split(' ')),
  })
