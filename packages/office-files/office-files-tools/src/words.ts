import type { Recounted, Seen, Unlaid } from '@omne-harness/office-files-engine'
import type { CallFailure } from '@omne-harness/tool-contract/provider'

/** Places named in one receipt. */
const PLACES = 20
function listed(all: readonly string[], between = '; '): string {
  const rest = all.length - PLACES
  return `${all.slice(0, PLACES).join(between)}${rest > 0 ? `${between}and ${String(rest)} more` : ''}`
}
const placed = ({ at, says }: Readonly<{ at: string; says: string }>) =>
  at === '' ? says : `${at}: ${says}`

/** What is said of a file: of its layout, where there is one here, and of what stands in it. */
export function renderText(
  seen: Seen | Unlaid,
  inside: Readonly<{ said: string }> | Unlaid,
): string {
  const layout =
    'none' in seen
      ? `Not shown: the layout program does not run on this computer: ${seen.said}. Tell the user that nobody looked at the layout.`
      : seenText(seen)
  return `${layout}\n${'none' in inside ? `Not looked into: ${inside.said}.` : inside.said}`
}

function seenText({ found, unmeasured, fonts, pages, pictures }: Seen): string {
  const shown = pictures.flatMap(({ page }) => (page === undefined ? [] : [page]))
  return [
    ...(shown.length === 0 || shown.length === pages
      ? []
      : [`Shown: ${shown.join(', ')} of ${String(pages)}; give pages to see others.`]),
    found.length === 0
      ? 'Measured, and nothing found wrong: look at the pictures for what cannot be measured.'
      : `Wrong, as measured:\n- ${listed(found.map(placed), '\n- ')}`,
    ...(unmeasured.length === 0 ? [] : [`Not measured: ${listed(unmeasured)}.`]),
    ...(fonts.length === 0
      ? []
      : [
          `Not on this computer, so the widths are not exact: ${listed(fonts)}. Say so if the layout matters.`,
        ]),
  ].join('\n')
}

const UNCOUNTED = {
  'unknown-name': 'a name or function not known here',
  outside: 'takes from another workbook',
  'no-answer': 'gave no value',
} as const
const isError = ({ value }: Readonly<{ value: string }>) => /^#[A-Z/0]+[!?]?$/u.test(value)

export function recountText({ written, apart, uncounted }: Recounted, hasBase: boolean): string {
  const errors = written.filter(isError)
  return [
    written.length === 0
      ? 'No value had to be written.'
      : `Written: ${listed(written.map(({ at, value }) => `${at} = ${value}`))}.`,
    ...(errors.length === 0
      ? []
      : [`Errors among them: ${listed(errors.map(({ at, value }) => `${at} ${value}`))}.`]),
    ...(apart.length === 0
      ? []
      : [
          `Left as they were, though counted otherwise here: ${listed(apart.map(({ at, kept, counted }) => `${at} keeps ${kept}, counted ${counted}`))}. ${hasBase ? 'They hang on nothing that changed; tell the user rather than write them over.' : 'If they hang on your change, send the call again with base.'}`,
        ]),
    ...(uncounted.length === 0
      ? []
      : [
          `Not counted: ${listed(uncounted.map(({ at, why }) => `${at} (${UNCOUNTED[why]})`))}. Excel counts them when the file is opened there.`,
        ]),
  ].join('\n')
}

const closed = (why: string, instead: string): CallFailure => ({ kind: 'closed', why, instead })
const UNCOUNTED_HERE = 'go on without it, and tell the user that the formulas were not counted'

export function unlaidFailure({ none, said }: Unlaid, name: string): CallFailure {
  switch (none) {
    case 'stopped':
      return {
        kind: 'reported',
        text: 'Stopped: the call was asked to stop before it did its work.',
      }
    case 'unavailable':
      return closed(`the layout program does not run on this computer: ${said}`, UNCOUNTED_HERE)
    case 'unreadable':
      return closed(
        `${name} cannot be taken: ${said}`,
        'do not hand it over: other programs may refuse it too. Make it again with a library, or start from a file that opens; if it is the user who gave it, ask for one that opens',
      )
    case 'too-large':
    case 'too-many':
      return closed(
        `${name} is too much at once: ${said}`,
        'ask for fewer pages, or one sheet and range',
      )
    case 'too-long':
      return closed(`${name} took too long: ${said}`, 'ask for fewer pages, or one sheet and range')
    case 'failed':
      return {
        kind: 'fault',
        what: `the layout program failed on ${name}: ${said}`,
        effect: 'none',
      }
  }
}
