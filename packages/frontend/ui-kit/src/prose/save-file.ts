import { bundledLanguagesInfo } from 'shiki'

const BYTE_ORDER_MARK = '\uFEFF'

export function saveFile(text: string, name: string, type: string): void {
  const marked = type.startsWith('text/csv') ? BYTE_ORDER_MARK + text : text
  saveBlob(new Blob([marked], { type }), name)
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

const EXTENSION_SHAPE = /^[a-z0-9]{1,8}$/

const EXTENSIONS: Readonly<Record<string, string>> = {
  'actionscript-3': 'as',
  applescript: 'applescript',
  elixir: 'ex',
  'emacs-lisp': 'el',
  latex: 'tex',
  matlab: 'm',
  mermaid: 'mmd',
  'objective-c': 'm',
  'objective-cpp': 'mm',
  ocaml: 'ml',
  perl: 'pl',
  powershell: 'ps1',
  purescript: 'purs',
  smalltalk: 'st',
  'system-verilog': 'sv',
}

const FILE_NAMES: Readonly<Record<string, string>> = {
  docker: 'Dockerfile',
  make: 'Makefile',
}

const LANGUAGES = new Map(
  bundledLanguagesInfo.flatMap(language =>
    [language.id, ...(language.aliases ?? [])].map(name => [name, language] as const),
  ),
)

function extensionOf(language: (typeof bundledLanguagesInfo)[number]): string {
  const own = EXTENSIONS[language.id]
  if (own !== undefined) return own
  const shaped = [language.id, ...(language.aliases ?? [])].filter(name =>
    EXTENSION_SHAPE.test(name),
  )
  return (
    shaped.reduce<string | undefined>(
      (shortest, name) =>
        shortest === undefined || name.length < shortest.length ? name : shortest,
      undefined,
    ) ?? 'txt'
  )
}

export function codeFileName(written: string): string {
  const language = LANGUAGES.get(written.trim().toLowerCase())
  if (language === undefined) return 'code.txt'
  return FILE_NAMES[language.id] ?? `code.${extensionOf(language)}`
}
