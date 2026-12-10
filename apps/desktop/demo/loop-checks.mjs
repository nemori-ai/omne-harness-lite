/**
 * What the acceptance walk measures on the line map (the visual standard's linemap.md, §3 to §6): on every shot that
 * draws one, whether it fits; in the motion scene, the clock of its two motions, read frame by frame. Each export is
 * a page script run with the walk's helpers.
 */

/** The problems of every line map shown, one line each; an empty list when everything fits (1px of slack). */
export const LINEMAP_FIT = `
  const near = (a, b) => Math.abs(a - b) <= 1
  const problems = []
  const visible = element => element.getClientRects().length > 0
  const nameOf = row => (row.querySelector('.omne-linemap-words')?.textContent ?? '?').trim().slice(0, 24)
  const controlOf = map => {
    const probe = document.createElement('div')
    probe.style.height = 'var(--omne-control-height)'
    map.append(probe)
    const height = probe.getBoundingClientRect().height
    probe.remove()
    return height
  }
  for (const map of document.querySelectorAll('.omne-linemap')) {
    if (!visible(map)) continue
    const label = map.getAttribute('aria-label') ?? 'a line map'
    const pane = map.closest('.omne-session-side, .omne-session-carrier') ?? document.body
    const box = map.getBoundingClientRect()
    const paneBox = pane.getBoundingClientRect()
    if (box.right > paneBox.right + 1) problems.push(label + ': passes its pane by ' + Math.round(box.right - paneBox.right) + 'px')
    if (map.scrollWidth > map.clientWidth + 1) problems.push(label + ': scrolls sideways')
    const control = controlOf(map)
    const rows = [...map.querySelectorAll('.omne-linemap-row')].filter(row => row.closest('.omne-linemap') === map && visible(row))
    rows.forEach((row, at) => {
      const rowBox = row.getBoundingClientRect()
      if (!near(rowBox.height, control)) problems.push(label + ' / ' + nameOf(row) + ': row ' + rowBox.height + 'px high, not ' + control)
      const next = rows[at + 1]?.getBoundingClientRect()
      if (next !== undefined && rowBox.bottom > next.top + 1) problems.push(label + ' / ' + nameOf(row) + ': overlaps the next row')
      for (const part of row.querySelectorAll('.omne-linemap-words, .omne-linemap-tail')) {
        const partBox = part.getBoundingClientRect()
        if (partBox.right > rowBox.right + 1) problems.push(label + ' / ' + nameOf(row) + ': ' + part.className + ' passes the row by ' + Math.round(partBox.right - rowBox.right) + 'px')
      }
      const words = row.querySelector('.omne-linemap-words')?.getBoundingClientRect()
      const tail = row.querySelector('.omne-linemap-tail')?.getBoundingClientRect()
      if (words !== undefined && tail !== undefined && tail.width > 0 && words.right > tail.left + 1) problems.push(label + ' / ' + nameOf(row) + ': the name runs into the end of the row')
      const seat = row.querySelector('.omne-linemap-seat')?.getBoundingClientRect()
      if (seat !== undefined && !near(seat.top + seat.height / 2, rowBox.top + rowBox.height / 2)) problems.push(label + ' / ' + nameOf(row) + ': the glyph is off the middle of its row')
    })
    for (const lines of map.querySelectorAll('.omne-linemap-lines')) {
      const region = lines.closest('.omne-linemap-region')?.getBoundingClientRect()
      const linesBox = lines.getBoundingClientRect()
      if (region === undefined) continue
      if (!near(linesBox.top, region.top) || !near(linesBox.height, region.height)) problems.push(label + ': the lines (' + Math.round(linesBox.top) + ', ' + Math.round(linesBox.height) + 'px) are not the rows (' + Math.round(region.top) + ', ' + Math.round(region.height) + 'px)')
    }
  }
  for (const panel of document.querySelectorAll('.omne-session-carrier-stop')) {
    if (!visible(panel)) continue
    const edge = panel.getBoundingClientRect().right
    for (const element of panel.querySelectorAll('*')) {
      if (!visible(element)) continue
      const right = element.getBoundingClientRect().right
      if (right > edge + 1) problems.push('the stop read on the right: ' + element.tagName.toLowerCase() + '.' + element.className + ' passes it by ' + Math.round(right - edge) + 'px')
    }
  }
  return problems`

/**
 * From here on, every frame reads what the line map's two motions draw: the dash offset of each line's brush and
 * the translation of the drop that comes down the trunk; only the frames where a value changed are kept, with the
 * frame before. The transitions' own events are kept beside them.
 */
export const MOTION_START = `
  const motion = { events: [], frames: [] }
  window.__motion = motion
  const kindOf = target =>
    target.classList?.contains('omne-linemap-brush') ? 'line' : target.classList?.contains('omne-session-children-drop') ? 'drop' : null
  for (const type of ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel'])
    document.addEventListener(type, event => {
      const what = kindOf(event.target)
      if (what === null || window.__motion !== motion) return
      const style = getComputedStyle(event.target)
      motion.events.push({ what, type, property: event.propertyName, at: event.timeStamp, duration: style.transitionDuration, easing: style.transitionTimingFunction })
    }, true)
  const ids = new WeakMap()
  const values = new Map()
  let before = performance.now()
  const sample = at => {
    if (window.__motion !== motion) return
    for (const element of document.querySelectorAll('.omne-linemap-brush, .omne-session-children-drop')) {
      if (!ids.has(element)) ids.set(element, values.size)
      const id = ids.get(element)
      const style = getComputedStyle(element)
      const value = kindOf(element) === 'line' ? style.strokeDashoffset : style.translate
      if (values.get(id) !== value) {
        const line = element.closest('[data-line]')?.getAttribute('data-line') ?? null
        motion.frames.push({ id, what: kindOf(element), line, at, before, value })
        values.set(id, value)
      }
    }
    before = at
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)`

/** Each element whose drawing changed, with the frames it changed on; the tokens the motions are held to. */
export const MOTION_READ = `
  const motion = window.__motion
  window.__motion = undefined
  const root = getComputedStyle(document.documentElement)
  const token = name => root.getPropertyValue(name).trim()
  const moved = new Map()
  for (const frame of motion.frames) {
    const seen = moved.get(frame.id) ?? { what: frame.what, line: frame.line, frames: [] }
    seen.frames.push(frame)
    moved.set(frame.id, seen)
  }
  return {
    moved: [...moved.values()].filter(one => one.frames.length > 1),
    events: motion.events,
    tokens: { layout: token('--omne-motion-layout'), glide: token('--omne-motion-ease-glide'), enter: token('--omne-motion-ease-enter') },
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }`

const FRAMES = 2
const FRAME_MS = 1000 / 60
const msOf = text =>
  text.endsWith('ms') ? Number.parseFloat(text) : Number.parseFloat(text) * 1000
const numbers = text => (text.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
const same = (a, b) =>
  a.replace(/\(.*$/, '') === b.replace(/\(.*$/, '') && numbers(a).join() === numbers(b).join()

/** Where a drawing is: the dash offset of a line's brush (1 not walked, 0 walked), the drop's height above the trunk. */
const placeOf = (what, value) => numbers(value).at(what === 'line' ? 0 : -1) ?? 0

/** The moves of one element: runs of frames that change it the same way with no still frame between them. */
function movesOf({ what, frames }) {
  const moves = []
  let last = placeOf(what, frames[0].value)
  for (const frame of frames.slice(1)) {
    const place = placeOf(what, frame.value)
    const way = Math.sign(place - last)
    const move = moves.at(-1)
    if (move !== undefined && move.way === way && frame.before - move.end < FRAME_MS * 1.5) {
      move.end = frame.at
      move.to = place
      move.count += 1
    } else
      moves.push({
        way,
        start: frame.before,
        first: frame.at,
        end: frame.at,
        from: last,
        to: place,
        count: 1,
      })
    last = place
  }
  return moves
}

/**
 * Judges what MOTION_READ gave. A line written (its offset to 0) and the drop come down (to the trunk) take their
 * token's time within two frames and run on its curve; a line that goes back to not walked does it in one frame; a move
 * cut short by the next change, or still under way when it was read, is not judged. With reduced motion, nothing moves over
 * more than one frame and no transition runs. Each of the two motions has to be seen at least once.
 */
export function judgeMotion(read) {
  const held = { line: read.tokens.glide, drop: read.tokens.enter }
  const want = msOf(read.tokens.layout)
  const lines = []
  let failed = false
  const say = (ok, text) => {
    failed ||= !ok
    lines.push(`MOTION ${text} ${ok ? 'ok' : 'OFF'}`)
  }
  for (const what of ['line', 'drop']) {
    let seen = 0
    for (const element of read.moved.filter(one => one.what === what)) {
      const moves = movesOf(element)
      moves.forEach((move, at) => {
        const name = `${what} ${element.line ?? ''} ${move.from} → ${move.to}`
        if (move.way > 0 && what === 'line')
          return say(move.count === 1, `${name}: back in ${move.count} frame(s)`)
        if (move.to !== 0)
          return lines.push(
            `MOTION ${name}: ${at === moves.length - 1 ? 'under way when read' : 'cut short by the next change'}`,
          )
        const took = (move.end - move.start + (move.end - move.first)) / 2
        seen += 1
        if (read.reduced)
          return say(move.count === 1, `${name}: ${move.count} frame(s) with reduced motion`)
        say(
          Math.abs(took - want) <= FRAMES * FRAME_MS,
          `${name}: ${Math.round(move.end - move.first)}–${Math.round(move.end - move.start)} ms over ${move.count} frames, token ${want} ms`,
        )
      })
    }
    const runs = read.events.filter(event => event.what === what && event.type === 'transitionrun')
    if (read.reduced) say(runs.length === 0, `${what} reduced: ${runs.length} transitions ran`)
    else {
      if (seen === 0) say(false, `${what}: never moved`)
      for (const run of runs)
        say(
          msOf(run.duration.split(',')[0]) === want &&
            same(run.easing.split(/,(?![^(]*\))/)[0], held[what]),
          `${what} transition ${run.property}: ${run.duration} ${run.easing}`,
        )
    }
  }
  return { lines, failed }
}
