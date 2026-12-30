const SVG = 'image/svg+xml'
/** The root stands within this much of the start; what is behind it is not looked at. */
const HEAD_BYTES = 65_536

const ROOT =
  /^\uFEFF?(?:\s|<\?[^]*?\?>|<!--[^]*?-->|<!DOCTYPE[^[>]*(?:\[[^]*?\]\s*)?>)*<(?:[\w.-]+:)?svg(?<attributes>(?:\s+[^\s=<>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/u
const ATTRIBUTE = /(?<name>[^\s=]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/gu

function rootAttributes(text: string): ReadonlyMap<string, string> {
  const written = ROOT.exec(text)?.groups?.['attributes'] ?? ''
  return new Map(
    [...written.matchAll(ATTRIBUTE)].map(({ groups }) => [
      groups?.['name'] ?? '',
      groups?.['double'] ?? groups?.['single'] ?? '',
    ]),
  )
}

const declarations = (style: string): ReadonlyMap<string, string> =>
  new Map(
    style.split(';').map(each => {
      const [name = '', ...value] = each.split(':')
      return [name.trim().toLowerCase(), value.join(':')]
    }),
  )

function hasProportion(viewBox: string | undefined): boolean {
  const [, , width = 0, height = 0] = (viewBox ?? '')
    .trim()
    .split(/[\s,]+/u)
    .map(Number)
  return width > 0 && height > 0
}

/** Left open to the room there is: not written, `auto`, or a share of that room. */
const isOpen = (length: string | undefined): boolean =>
  length === undefined || /^\s*(?:auto|[^%]*%)?\s*$/iu.test(length)

/** Whether a picture says how wide it is. One that gives a proportion alone has no width where the room fits itself to
 * the picture; the width a browser then tells of it is not 0, so it is read from the root tag. What cannot be read
 * counts as having one. */
export function hasOwnWidth(bytes: Uint8Array, mediaType: string): boolean {
  if (mediaType !== SVG) return true
  const root = rootAttributes(new TextDecoder().decode(bytes.subarray(0, HEAD_BYTES)))
  if (!hasProportion(root.get('viewBox'))) return true
  const style = declarations(root.get('style') ?? '')
  return ['width', 'height'].some(side => !isOpen(style.get(side) ?? root.get(side)))
}
