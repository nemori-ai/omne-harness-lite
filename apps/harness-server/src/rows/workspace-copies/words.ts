import {
  reasonOf,
  type CopyFinished,
  type CopyReason,
  type CopyView,
  type CopyWhy,
  type FilesNamed,
  type LandingStanding,
  type LandingStop,
  type LandingWord,
  type LineFinished,
  type Rework,
} from '@omne-harness/workspace-contract'

const NAMED = 10

export function filesText({ count, first }: FilesNamed): string {
  const shown = first.slice(0, NAMED)
  const more = count - shown.length
  return `${shown.join(', ')}${more > 0 ? `, and ${String(more)} more` : ''}`
}

type Entangled = Extract<LandingStanding, { kind: 'entangled' }>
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
  (said === null
    ? '. What it printed could not be had'
    : said === ''
      ? ''
      : `. The end of what it printed:\n${said}\n`)

const OF_THE_FIRST = 'it is to be prepared first, and '
const NOT_KNOWN = 'what came of it is not known'
const NOT_TO_ITS_END = 'it could not be run to its end'
/** A reason in a sentence: a person is told it in words of their own, by the same fixed word. */
const SENTENCES: Readonly<Record<CopyReason, string>> = {
  'git-missing': 'no git is installed here',
  'git-too-old': 'the git here is too old',
  'no-commit-yet': 'the repository has no commit yet; make one first',
  'other-repositories': 'other repositories are in the directory',
  'same-name-on-disk': 'two of its names are one name on this disk',
  'name-not-text': 'a file name is not UTF-8 text',
  'not-a-place': 'it is no place for a copy',
  'root-not-in-copy': 'another root of this work lies in it and is not part of the copy',
  'checkpoint-gone': 'a checkpoint it needs is not kept any more',
  'copy-gone': 'the copy is not there any more',
  'kept-nothing': 'nothing was kept of it',
  'kept-no-more': 'it is kept no more',
  'not-on-record': 'why it stopped is not on record',
  'another-not-built': 'another copy for the same work could not be made',
  stopped: 'the making of it was stopped',
  'store-away': 'the records cannot be read or written now',
  'not-json': 'it is not JSON, in line',
  'wrong-value': 'a value in it is wrong',
  'not-readable': 'it is no file that can be read',
  'not-allowed': 'it was not allowed',
  'timed-out': 'it did not end within these seconds',
  'end-not-known': NOT_KNOWN,
  'not-run-to-its-end': NOT_TO_ITS_END,
  'prepare-exit': `${OF_THE_FIRST}that ended with exit code`,
  'prepare-not-allowed': `${OF_THE_FIRST}that was not allowed`,
  'prepare-timed-out': `${OF_THE_FIRST}that did not end within these seconds`,
  'prepare-end-not-known': `${OF_THE_FIRST}${NOT_KNOWN}`,
  'prepare-not-run-to-its-end': `${OF_THE_FIRST}${NOT_TO_ITS_END}`,
  said: '',
}

export function reasonText(reason: string): string {
  const { word, about } = reasonOf(reason)
  if (word === 'said') return about
  return about === '' ? SENTENCES[word] : `${SENTENCES[word]}: ${about}`
}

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
      return `the check \`${rework.command}\` could not be run: ${reasonText(rework.reason)}`
    case 'settings-unreadable':
      return `${rework.file} cannot be read: ${reasonText(rework.reason)}`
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
      return `the source cannot be read or written now: ${reasonText(stop.reason)}`
    case 'source-gone':
      return `the source is not there: ${reasonText(stop.reason)}`
    case 'copy-gone':
      return `the copy is not there: ${reasonText(stop.reason)}`
    case 'copy-away':
      return `the copy cannot be read: ${reasonText(stop.reason)}`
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
      return reasonText(stop.reason)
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
      return `the copy was not made: ${reasonText(why.reason)}`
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

export function notTakenText(clash: Clash & Readonly<{ theirs: string | null }>): string {
  const { lines, theirs } = clash
  const at = lines?.map(({ left }) => String(left.start + 1)).join(', ') ?? ''
  const where = at === '' ? '' : ` It is at line ${at} of your file.`
  const now = theirs === null ? '' : ` What the other side has there now:\n${theirs}\n`
  return `${NOT_TAKEN_HEAD}${clashText(clash)}.${where} It was not brought into your copy, and your file is as you left it.${now} Go on with your work. You bring the two together when you end this round.`
}
export const NOT_TAKEN_HEAD = 'The source changed where you changed it too: '

const placesText = (places: Entangled['places']): string =>
  places
    .slice(0, NAMED)
    .map(({ path, lines, putAside }) => {
      const at = lines.length === 0 ? '' : ` (line ${lines.join(', ')})`
      return `${path}${at}${putAside === null ? '' : `, where what somebody wrote meanwhile is kept apart as ${putAside}`}`
    })
    .join('; ')

const namesText = (by: Entangled['with']): string => {
  const names = by.flatMap(each => (each.kind === 'named' ? [`"${each.name}"`] : []))
  return names.length === 0 ? 'later changes' : `what ${names.join(', ')} did later`
}

export const TAKEN_OUT_HEAD = 'What landed in the source was changed: '
const WHERE =
  'Work where you work now: in a copy of your own, it goes into the source when your round ends; in the source itself, run its checks yourself.'

const notThereText = (standing: LandingStanding): string =>
  standing.kind === 'out' && standing.notThere !== undefined
    ? ` Files it had made were not in their place any more, so nothing of them was taken out, and they may be there by another name: ${filesText(standing.notThere)}.`
    : ''

export function wordText({ landing, what, askedBy }: LandingWord): string {
  const name = landing.kind === 'own' && landing.name !== '' ? `"${landing.name}"` : 'that work'
  const files = filesText(landing.files)
  const who = askedBy === null ? 'A person' : 'Another agent'
  const { standing } = landing
  const at = `(landing ${landing.landing}: ${files})`
  if (what === 'unfinished')
    return `${TAKEN_OUT_HEAD}only a part of ${name} came into it ${at}. The rest is still in its copy.${recordText(landing.landing)}`
  if (what === 'redone')
    return `${TAKEN_OUT_HEAD}${who.toLowerCase()} brought ${name} in again ${at}. See that what you did since still holds with it. ${WHERE}`
  if (what === 'undone' || standing.kind !== 'entangled')
    return `${TAKEN_OUT_HEAD}${who.toLowerCase()} took ${name} out again ${at}.${notThereText(standing)} That was meant: do not bring it back. See to what needed it, and put right only that. ${WHERE}`
  const wanted = standing.toward === 'out' ? 'taken out again' : 'brought in again'
  return `${TAKEN_OUT_HEAD}${name} is to be ${wanted} ${at}, and that cannot be done by itself: ${tangleText(standing)} ${WHERE} If it cannot be done, say why when you end the round.`
}

const movedText = ({ moved, isUnseen }: Entangled): string => {
  if (moved.count === 0) return 'Nothing of it is done yet.'
  return isUnseen === true
    ? `The source could not be read when it stopped, so look which of these are done: ${filesText(moved)}.`
    : `Done already: ${filesText(moved)}.`
}

function tangleText(standing: Entangled): string {
  const { toward, places, why, with: by } = standing
  const reason =
    why === null
      ? `${namesText(by)} hangs together with it at ${placesText(places)}`
      : stopText(why)
  const act = toward === 'out' ? 'Take out' : 'Bring in'
  return `${reason}. ${movedText(standing)} ${act} by hand what it brought there, and leave what others did.`
}

export const byText = (by: Clash['with']): string =>
  by.length === 0 ? 'a person or a program' : by.map(whomText).join(', ')

const STAGES: Readonly<Record<CopyView['state']['kind'], string>> = {
  building: 'being made',
  open: 'open',
  landing: 'landing now',
  rework: 'sent back',
  unfinished: 'only a part of it is in the source',
  closed: 'closed',
}
export const stageText = (stage: CopyView['state']['kind']): string => STAGES[stage]

export function landingWordsOf(standing: LandingStanding): string {
  switch (standing.kind) {
    case 'in':
    case 'out': {
      const { couldNot } = standing
      const now =
        standing.kind === 'in' ? 'in the source' : 'undone: its files are out of the source'
      const back = standing.untilMs === null ? '; it can be moved no more' : ''
      const not =
        couldNot === null
          ? ''
          : `; it was last asked to go ${couldNot.toward === 'out' ? 'out' : 'in again'}, and nothing of that was done: ${stopText(couldNot.why)}`
      return `${now}${back}${not}${notThereText(standing) && `;${notThereText(standing)}`}`
    }
    case 'going':
      return `${standing.toward === 'out' ? 'being taken out' : 'being brought in again'}${standing.waitsFor === null ? '' : `, once ${whomText(standing.waitsFor)} is written`}`
    case 'entangled':
      return `it cannot be ${standing.toward === 'out' ? 'taken out' : 'brought in again'} by itself: ${tangleText(standing)}`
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
      return 'Put right what keeps it from running, or how it is written in `copies.check`. If it cannot run here at all, IsolatedCopies land_unchecked, with why, lets this land without it.'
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
