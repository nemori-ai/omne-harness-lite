const RECOMMENDED = /\s*[(（](?:recommended|推荐)[)）]\s*$/iu

/** The tool that asks marks the option it recommends at the end of its label; a person reads that as a word beside the name. */
export function labelOf(label: string): Readonly<{ text: string; recommended: boolean }> {
  const text = label.replace(RECOMMENDED, '')
  return text === '' || text === label
    ? { text: label, recommended: false }
    : { text, recommended: true }
}
