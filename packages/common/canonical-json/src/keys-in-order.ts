/** Up to this many keys are put in order where they are; `sort` makes arrays of its own for each call. */
const FEW = 32

/** The own enumerable string keys in the order of their code units, as `Object.keys(value).sort()` gives them. */
export function keysInOrder(value: object): string[] {
  const keys = Object.keys(value)
  if (keys.length > FEW) return keys.sort()
  for (let at = 1; at < keys.length; at += 1) {
    const key = keys[at]!
    let to = at
    for (; to > 0 && keys[to - 1]! > key; to -= 1) keys[to] = keys[to - 1]!
    keys[to] = key
  }
  return keys
}

/** The text of an object with its keys in order. Each member is read once and written by `textOf`; one it gives no text for is left out. */
export function objectText(value: object, textOf: (member: unknown) => string | undefined): string {
  let text = '{'
  for (const key of keysInOrder(value)) {
    const written = textOf(Reflect.get(value, key))
    if (written === undefined) continue
    if (text !== '{') text += ','
    text += `${JSON.stringify(key)}:${written}`
  }
  return `${text}}`
}
