/** JSON text with its whitespace laid out two spaces deep and every token kept as written; null when it is not JSON. */
export function jsonLayout(text: string): string | null {
  try {
    JSON.parse(text)
  } catch {
    return null
  }
  let out = ''
  let depth = 0
  const line = (): string => `\n${'  '.repeat(depth)}`
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? ''
    if (char === '"') {
      const start = at
      for (at += 1; text[at] !== '"'; at += 1) if (text[at] === '\\') at += 1
      out += text.slice(start, at + 1)
    } else if (char === '{' || char === '[') {
      const rest = text.slice(at + 1).trimStart()
      const empty = rest.startsWith(char === '{' ? '}' : ']')
      if (empty) {
        out += char === '{' ? '{}' : '[]'
        at = text.length - rest.length
      } else {
        depth += 1
        out += char + line()
      }
    } else if (char === '}' || char === ']') {
      depth -= 1
      out += line() + char
    } else if (char === ',') out += char + line()
    else if (char === ':') out += ': '
    else if (!/\s/.test(char)) out += char
  }
  return out
}
