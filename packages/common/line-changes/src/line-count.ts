const END = 10

/** Counts the lines of a file as it is read, part by part. A last line without an end counts; what is empty has none. */
export function lineCount() {
  let [ends, last] = [0, END]
  return {
    add(part: Uint8Array): void {
      for (let at = part.indexOf(END); at >= 0; at = part.indexOf(END, at + 1)) ends += 1
      last = part.at(-1) ?? last
    },
    lines: (): number => ends + (last === END ? 0 : 1),
  }
}
