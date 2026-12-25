/** The rows of a CSV text as RFC 4180 writes them: quoted fields may hold commas, line breaks and doubled quotes; a line with nothing on it is no row. */
export function csvRows(text: string): readonly (readonly string[])[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let seen = false
  const endField = (): void => {
    row.push(field)
    field = ''
  }
  const endRow = (): void => {
    endField()
    if (seen || row.length > 1 || row[0] !== '') rows.push(row)
    row = []
    seen = false
  }
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[at + 1] === '"') {
        field += '"'
        at += 1
      } else quoted = false
    } else if (char === '"' && field === '') {
      quoted = true
      seen = true
    } else if (char === ',') endField()
    else if (char === '\n') endRow()
    else if (char === '\r') {
      if (text[at + 1] !== '\n') endRow()
    } else field += char
  }
  if (field !== '' || row.length > 0 || seen) endRow()
  return rows
}
