const WINGDINGS: Readonly<Record<string, string>> = {
  '6C': '●',
  '6E': '■',
  '6F': '☐',
  '71': '☐',
  A1: '○',
  A7: '▪',
  A8: '☐',
  D8: '➢',
  E0: '→',
  FB: '✗',
  FC: '✓',
  FD: '☒',
  FE: '☑',
}
const WINGDINGS_2: Readonly<Record<string, string>> = {
  '4F': '✗',
  '50': '✓',
  '51': '☒',
  '52': '☑',
  '53': '☒',
  '54': '☒',
  A3: '☐',
}

/** A character of a font of symbols as one that any font has. */
export function symbolOf(font: string, char: string): string | undefined {
  const code = char.slice(-2).toUpperCase()
  if (font === 'Wingdings') return WINGDINGS[code]
  return font === 'Wingdings 2' ? WINGDINGS_2[code] : undefined
}
