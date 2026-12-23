/** Gives every whole line of what comes in pieces. The start of a line is kept in its pieces until its end has come:
 *  a line may be a picture of many megabytes, and to join and search it anew at each piece costs its length each time. */
export function linesOf(give: (line: string) => void): (piece: string) => void {
  let begun: string[] = []
  return piece => {
    const [end = '', ...rest] = piece.split('\n')
    begun.push(end)
    if (rest.length === 0) return
    const last = rest.pop() ?? ''
    const lines = [begun.join(''), ...rest]
    begun = [last]
    for (const line of lines) if (line !== '') give(line)
  }
}
