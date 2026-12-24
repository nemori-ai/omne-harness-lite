import {
  CodeLanguageFormat,
  type CodeHighlightAdapter,
  type CodeHighlightToken,
} from '@ai-markdown/react/components/code/plain'
import { bundledLanguages, createHighlighter, type BundledLanguage, type Highlighter } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

import { RESTRAINED_THEME } from './code-highlight.ts'

const THEME = 'omne-restrained'
/** A line this long is shown plain. The bound is on the size of the work, so the same code is coloured the same on any machine; a bound on time would cut a line short when the machine is busy and still call it coloured. */
const LONGEST_LINE = 2000

let starting: Promise<Highlighter> | undefined
let engine: Highlighter | undefined
const loaded = new Set<string>()
const loading = new Map<string, Promise<void>>()

const isBundled = (language: string): language is BundledLanguage => language in bundledLanguages

function start(): Promise<Highlighter> {
  starting ??= createHighlighter({
    themes: [RESTRAINED_THEME],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  }).then(made => {
    engine = made
    return made
  })
  return starting
}

function load(language: BundledLanguage): Promise<void> {
  let pending = loading.get(language)
  if (pending === undefined) {
    pending = start()
      .then(made => made.loadLanguage(language))
      .then(() => void loaded.add(language))
    loading.set(language, pending)
  }
  return pending
}

export const SHIKI_ADAPTER: CodeHighlightAdapter = {
  languageFormat: CodeLanguageFormat.Shiki,
  supports: isBundled,
  isReady: ({ language }) => engine !== undefined && loaded.has(language),
  prepare: ({ language }) => (isBundled(language) ? load(language) : undefined),
  highlight({ code, language }) {
    if (engine === undefined || !loaded.has(language)) return undefined
    const source = code.endsWith('\n') ? code.slice(0, -1) : code
    const lines = engine.codeToTokens(source, {
      lang: language as BundledLanguage,
      theme: THEME,
      tokenizeMaxLineLength: LONGEST_LINE,
      tokenizeTimeLimit: 0,
    }).tokens
    const tokens: CodeHighlightToken[] = []
    lines.forEach((line, at) => {
      if (at > 0) tokens.push({ text: '\n' })
      for (const token of line)
        tokens.push({
          text: token.content,
          ...(token.color === undefined ? {} : { color: token.color }),
          ...(token.fontStyle !== undefined && token.fontStyle > 0
            ? { fontStyle: token.fontStyle }
            : {}),
        })
    })
    return { tokens }
  },
}
