import type {
  CopyFinished,
  CopyWhy,
  FilesNamed,
  LandingStop,
  LineFinished,
  Rework,
} from '@omne-harness/workspace-contract'

const NAMED = 10

export function filesText({ count, first }: FilesNamed): string {
  const shown = first.slice(0, NAMED)
  const more = count - shown.length
  return `${shown.join(', ')}${more > 0 ? `, and ${String(more)} more` : ''}`
}

type Clash = Extract<Rework, { kind: 'clashing' }>['clashes'][number]

const whomText = (by: Clash['with'][number]): string =>
  by.kind === 'named' ? `"${by.name}"` : 'another participant'

function clashText({ path, kind, with: others, putAside }: Clash) {
  const [latest] = others
  const whom = latest === undefined ? 'a person or a program' : whomText(latest)
  const how = {
    'same-lines': 'changed the same lines',
    'gone-and-changed': 'one side removed it and the other changed it',
    'whole-file': 'both sides changed it, and it cannot be merged by lines',
    'file-and-directory': 'it is a file on one side, where the other side has a directory',
  }[kind]
  const at = putAside === null ? '' : `, and is kept apart as ${putAside}`
  return `${path} (${how}; the other side is by ${whom}${at})`
}

const failedText = ({ command, brief, said }: Extract<Rework, { kind: 'check-failed' }>) =>
  `the check \`${command}\` did not pass${brief === null ? '' : ` (${brief})`}` +
  (said === '' ? '' : `. The end of what it printed:\n${said}\n`)

function reworkText(rework: Rework): string {
  switch (rework.kind) {
    case 'clashing':
      return `it clashes with what is in the source now: ${rework.clashes
        .slice(0, NAMED)
        .map(clashText)
        .join('; ')}`
    case 'markers-left':
      return `marks of a clash are still in ${filesText(rework.files)}`
    case 'brought-in':
      return `the source brought in ${filesText(rework.files)}, and nobody looked at the two together`
    case 'check-failed':
      return failedText(rework)
    case 'unchecked':
      return `the check \`${rework.command}\` could not be run: ${rework.reason}`
    case 'settings-unreadable':
      return `${rework.file} cannot be read: ${rework.reason}`
    case 'still-changing':
      return `something still writes in the copy: ${filesText(rework.files)}`
  }
}

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u
const branch = (name: string | null) =>
  name === null ? 'no branch' : COMMIT.test(name) ? `the commit ${name.slice(0, 12)}` : name

const notTaken = (files: Extract<LandingStop, { kind: 'cannot-write' }>['files']) =>
  files
    .slice(0, NAMED)
    .map(({ path, why }) => `${path} (${why})`)
    .join(', ')

/** For whoever reads of a landing that wrote a part: where to find the rest of it told. */
export const recordText = (landing: string): string =>
  ` The record of landing ${landing} tells what it wrote, and where what others wrote meanwhile is kept.`

function stopText(stop: LandingStop): string {
  switch (stop.kind) {
    case 'source-away':
      return `the source cannot be read or written now: ${stop.reason}`
    case 'source-gone':
      return `the source is not there: ${stop.reason}`
    case 'copy-gone':
      return `the copy is not there: ${stop.reason}`
    case 'copy-away':
      return `the copy cannot be read: ${stop.reason}`
    case 'not-permitted':
      return 'the workspace is not open to this tenant any more'
    case 'other-branch':
      return `the source is on ${branch(stop.now)} now, and the copy is from ${branch(stop.was)}`
    case 'under-way':
      return `a ${stop.what} is under way in the source`
    case 'cannot-write':
      return `these cannot be written in the source: ${notTaken(stop.files)}`
    case 'copy-cannot-take':
      return `what others changed in the source cannot be written in the copy: ${notTaken(stop.files)}`
    case 'no-room':
      return 'there is no room left on the disk of the source'
    case 'unsupported':
      return stop.reason
    case 'source-keeps-changing':
      return 'something kept writing in the source'
    case 'out-of-time':
      return 'the time to settle it was over'
    case 'given-up':
      return `it came back too often, last because ${reworkText(stop.rework)}`
  }
}

/** Why a copy stands as it does, as whoever dispatched the work is told. */
export function whyText(why: CopyWhy): string {
  switch (why.kind) {
    case 'discarded':
      return why.repositoriesNotKept === undefined
        ? 'the copy was discarded'
        : `the copy was discarded, and the repositories in it were not kept: ${filesText(why.repositoriesNotKept)}`
    case 'all-landed':
      return 'all of it landed'
    case 'not-built':
      return `the copy was not made: ${why.reason}`
    case 'clashing':
    case 'markers-left':
    case 'brought-in':
    case 'check-failed':
    case 'unchecked':
    case 'settings-unreadable':
    case 'still-changing':
      return reworkText(why)
    default:
      return stopText(why)
  }
}

/** Both openings are known to whoever tells a reminder from what a person says. */
export const BROUGHT_IN_HEAD = 'Your changes are not in the source yet: '
export const NOT_LANDED_HEAD = 'Your changes were not taken into the source: '

const KEPT = 'Your copy is kept, with your work in it. '
const TOLD =
  'Whoever asked for the work is told the same. Say so when you report; do not write to the source yourself.'
const isThere = ({ kind }: LandingStop) => kind !== 'copy-gone' && kind !== 'copy-away'

const SETTLE =
  'Settle each place so that what the other side meant is kept beside what you meant, take the marks out, and see that the two work together. Where nobody is named, a person or a program wrote it: keep what they meant.'

function nextText(rework: Rework): string {
  switch (rework.kind) {
    case 'clashing':
    case 'markers-left':
      return SETTLE
    case 'brought-in':
      return 'The project names no check, so see for yourself that your work still holds with it, and put right what does not.'
    case 'check-failed':
      return 'It ran in your copy, where what others changed in the source is as well, so either side may be the cause. Put it right there.'
    case 'unchecked':
      return 'Put right what keeps it from running, or how it is written in `copies.check`.'
    case 'settings-unreadable':
      return 'Put that file right.'
    case 'still-changing':
      return 'Stop what you left running in the background, or wait for it to end.'
  }
}

const broughtText = ({ files, by }: Extract<Rework, { kind: 'brought-in' }>): string => {
  const names = by.flatMap(each => (each.kind === 'named' ? [`"${each.name}"`] : []))
  const who = names.length === 0 ? 'others' : names.join(', ')
  return `${who} changed the source meanwhile, and what they changed is in your copy now: ${filesText(files)}`
}

/** What the agent does next in the same round, before it says again that it is done. */
export const sentBackText = (rework: Rework): string =>
  `${BROUGHT_IN_HEAD}${rework.kind === 'brought-in' ? broughtText(rework) : `${reworkText(rework)}${inCopyText(rework)}`}. ${nextText(rework)} When you end this round again, your changes go into the source.`

/** Where the agent finds the two sides: the marks alone would leave it to look for what is not there. */
function inCopyText(rework: Rework): string {
  if (rework.kind !== 'clashing') return ''
  const those = (is: (clash: Clash) => boolean, text: (files: string) => string) => {
    const paths = rework.clashes.filter(is).map(({ path }) => path)
    return paths.length === 0 ? '' : `; ${text(filesText({ count: paths.length, first: paths }))}`
  }
  const isNamedTwice = ({ kind }: Clash) => kind === 'file-and-directory'
  return [
    those(
      ({ inCopy }) => inCopy === 'both',
      files => `both sides are in your copy now, between marks, in ${files}`,
    ),
    those(
      ({ inCopy }) => inCopy === 'theirs',
      files => `what the other side made of it is in your copy again: ${files}`,
    ),
    those(
      clash => clash.inCopy === 'own' && !isNamedTwice(clash),
      files => `your copy has only your side of ${files}`,
    ),
    those(
      isNamedTwice,
      files =>
        `your copy has only your side of ${files}, and nothing of it can come together before yours has another name`,
    ),
  ].join('')
}

function unlanded(
  finished: CopyFinished,
): Readonly<{ why: string; landing: string | null }> | null {
  if (finished.kind === 'ended') {
    const { end } = finished
    if (end.kind === 'stopped') return { why: stopText(end.stop), landing: end.landing }
    return end.kind === 'called-away' ? { why: 'the round went on', landing: null } : null
  }
  if (finished.kind !== 'refused') return null
  return { why: `the copy is ${finished.reason}`, landing: null }
}

/** Null where all of it came to its sources, or there was nothing to bring. */
export function notLandedText({ copies }: LineFinished): string | null {
  const found = copies.flatMap(({ finished }) => unlanded(finished) ?? [])
  if (found.length === 0) return null
  const partly = found
    .flatMap(({ landing }) => landing ?? [])
    .map(landing => ` Some of its files are in the source already.${recordText(landing)}`)
    .join('')
  const isKept = copies.every(
    ({ finished }) =>
      finished.kind !== 'ended' || finished.end.kind !== 'stopped' || isThere(finished.end.stop),
  )
  return `${NOT_LANDED_HEAD}${found.map(({ why }) => why).join('; ')}.${partly} ${isKept ? KEPT : ''}${TOLD}`
}
