import type { FramedSeen, Structure, Until } from '@omne-harness/interface-protocol'

const MOST_LINES = 120

function depthOf(structure: Structure, index: number): number {
  let depth = 0
  for (let at = structure.parts[index]?.within ?? null; at !== null && depth < 64; depth += 1)
    at = structure.parts[at]?.within ?? null
  return depth
}

/** What was waited for and whether it came. */
export function waitedLine(until: Until | undefined, met: boolean): string[] {
  if (until === undefined) return []
  const what = `${until.part}${until.text === undefined ? '' : ` with ${JSON.stringify(until.text)}`}`
  return met
    ? [`waited for ${what}: it came`]
    : [
        `waited ${String(until.seconds)} s for ${what}: it did not come; this is what was drawn then`,
      ]
}

/** A page drawn inside a part, by what it said itself: its text, its controls and why its script failed. */
function framedLines(framed: FramedSeen, indent: string): string[] {
  const { label, answered, text, controls, more, faults } = framed
  const titled = label === '' ? '' : ` ${JSON.stringify(label)}`
  const drawn = answered ? JSON.stringify(text) : 'it did not answer, so what it shows is not known'
  const how =
    controls.length === 0
      ? ''
      : '   (act names its controls with the part above and control=<name>)'
  return [
    `${indent}page drawn inside${titled}   ${drawn}${how}`,
    ...faults.map(fault => `${indent}  its script failed: ${fault}`),
    ...controls.map(({ name, role, value, box: { x, y, w, h } }) => {
      const now = value === '' ? '' : ` = ${JSON.stringify(value)}`
      return `${indent}  control ${JSON.stringify(name)} ${role}${now}   ${String(x)},${String(y)} ${String(w)}x${String(h)}`
    }),
    ...(more === 0 ? [] : [`${indent}  … ${String(more)} more controls`]),
  ]
}

/** A structure as lines: the window and the page, what is open on top, then each part under its parent, with the pages drawn inside it; at most 120 lines. */
export function structureLines(structure: Structure, part: string | undefined): string[] {
  const { width, height, page, parts, layers, more, framed = [] } = structure
  if (part !== undefined && parts.length === 0)
    return [
      `there is no part ${JSON.stringify(part)} drawn now. Structure without a part shows the whole, and with OmneExtensionPoints among your tools, tree lists the parts.`,
    ]
  const head = `window ${String(width)}x${String(height)}   page ${page ?? 'not told'}   ${String(parts.length + more)} parts${part === undefined ? '' : ` in ${part}`}`
  const open = layers.map(
    layer =>
      `  ${layer.role}${layer.label === '' ? '' : ` ${JSON.stringify(layer.label)}`}   ${JSON.stringify(layer.text)}`,
  )
  const drawn = parts.flatMap((each, index) => {
    const { x, y, w, h } = each.box
    const indent = '  '.repeat(depthOf(structure, index) + 1)
    const hidden = each.visible ? '' : '   hidden'
    const text = each.text === '' ? '' : `   ${JSON.stringify(each.text)}`
    return [
      `${indent}${each.part}   ${String(x)},${String(y)} ${String(w)}x${String(h)}${hidden}${text}`,
      ...framed.filter(at => at.within === index).flatMap(at => framedLines(at, `${indent}  `)),
    ]
  })
  const elsewhere = framed.filter(at => at.within === null).flatMap(at => framedLines(at, '  '))
  const lines = [
    head,
    ...(open.length === 0 ? [] : ['open on top:', ...open]),
    'parts:',
    ...drawn,
    ...elsewhere,
  ]
  if (lines.length <= MOST_LINES && more === 0) return lines
  const kept = lines.slice(0, MOST_LINES - 1)
  const left = lines.length - kept.length + more
  return [
    ...kept,
    `… ${String(left)} more lines: give part=<name> to read one part and what is in it`,
  ]
}
