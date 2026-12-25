/** UTF-16 sorts a surrogate pair before U+E000 to U+FFFF, UTF-8 after them. */
const asUtf8Sorts = (unit: number) =>
  unit < 0xd800 ? unit : unit < 0xe000 ? unit + 0x2000 : unit - 0x800

/** The order of the UTF-8 bytes of two names, which the native helpers sort by too. */
export function byBytes(left: string, right: string): number {
  const shared = Math.min(left.length, right.length)
  for (let at = 0; at < shared; at++) {
    const [a, b] = [left.charCodeAt(at), right.charCodeAt(at)]
    if (a !== b) return asUtf8Sorts(a) - asUtf8Sorts(b)
  }
  return left.length - right.length
}

export function isEntryName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[/\0]/u.test(name)
}

export function childPath(directory: string, below: string): string {
  return `${directory.replace(/[/\\]+$/u, '')}/${below}`
}
