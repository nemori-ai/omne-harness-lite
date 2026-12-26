// Loaded into every process of a lab with `--import`. Knows each Map, Set and AbortSignal by the function that made it,
// and on a new word in $OMNE_HELD_DIR/ask writes what each of those functions still holds after a full collection.
import { appendFileSync, readFileSync } from 'node:fs'
import { getEventListeners } from 'node:events'
import { fileURLToPath } from 'node:url'
import v8 from 'node:v8'
import vm from 'node:vm'
import { isMainThread } from 'node:worker_threads'

const directory = process.env['OMNE_HELD_DIR']
const role = /--role (\w+)/u.exec(process.argv.join(' '))?.[1]

const lines = new Map()
/** A bundle names the module above its code: the last such line before the place is the module it is in. */
function moduleAt(file, line) {
  let text = lines.get(file)
  if (text === undefined) lines.set(file, (text = readFileSync(file, 'utf8').split('\n')))
  for (let at = line - 1; at >= 0; at -= 1) {
    const named = /^\/\/ (\S+\.(?:js|mjs|cjs))$/u.exec(text[at])
    if (named !== null) return named[1]
  }
  return file
}

/** A field of a class is made in a frame that is named one way or another from run to run: `new` stands for them all. */
const calledIn = (frame, name) =>
  name === '' || name.startsWith('<') || /^\s*at new /u.test(frame)
    ? 'new'
    : name.replace(/^(?:Object|Module)\./u, '').replace(/\d+$/u, '')

function placeOf(frame) {
  const found = /^\s*at (?:(?:async |new )*(.*?) \()?(?:file:\/\/)?(\/.*?):(\d+):\d+\)?$/u.exec(
    frame,
  )
  if (found === null) return undefined
  const [, name = '', path, line] = found
  const file = path.includes('/dist/bundle/') ? moduleAt(path, Number(line)) : path
  const ours = /(?:^|\/)(packages\/[^/]+\/[^/]+)\/dist\/(.*)\.js$/u.exec(file)
  const member =
    ours?.[1] ?? (file.includes('node_modules') ? 'node_modules' : 'apps/harness-server')
  const module =
    ours?.[2] ??
    file.replace(/^.*(?:\/harness-server\/dist\/|node_modules\/)/u, '').replace(/\.[cm]?js$/u, '')
  return `${member}/${module} ${calledIn(frame, name)}`
}

if (directory !== undefined && isMainThread && role !== undefined) {
  v8.setFlagsFromString('--expose-gc')
  const collect = vm.runInNewContext('gc')
  const { Map: PlainMap, Set: PlainSet, AbortController: PlainController } = globalThis
  const here = fileURLToPath(import.meta.url)
  const places = new PlainMap()
  const made = new PlainMap()

  const note = (kind, one) => {
    const before = Error.stackTraceLimit
    Error.stackTraceLimit = 5
    const { stack } = new Error()
    Error.stackTraceLimit = before
    const frame = stack
      .split('\n')
      .find(line => /^\s*at /u.test(line) && !line.includes(here) && !line.includes('node:'))
    if (frame === undefined) return
    const key = `${kind}|${frame}`
    let kept = made.get(key)
    if (kept === undefined) made.set(key, (kept = []))
    kept.push(new WeakRef(one))
    if (kept.length % 4096 === 0)
      made.set(
        key,
        kept.filter(ref => ref.deref() !== undefined),
      )
  }
  const noting = (plain, kind, of = one => one) =>
    new Proxy(plain, {
      construct(target, args, given) {
        const one = Reflect.construct(target, args, given)
        note(kind, of(one))
        return one
      },
    })
  globalThis.Map = noting(PlainMap, 'Map')
  globalThis.Set = noting(PlainSet, 'Set')
  globalThis.AbortController = noting(PlainController, 'signal', one => one.signal)

  const sizeOf = one =>
    one instanceof AbortSignal ? 1 + getEventListeners(one, 'abort').length : 1 + one.size
  const held = () => {
    const sums = {}
    for (const [key, kept] of made) {
      const [kind, frame] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)]
      if (!places.has(frame)) places.set(frame, placeOf(frame))
      const place = places.get(frame)
      if (place === undefined) continue
      let sum = 0
      for (const ref of kept) {
        const one = ref.deref()
        if (one !== undefined) sum += sizeOf(one)
      }
      if (sum > 0) sums[`${place} ${kind}`] = (sums[`${place} ${kind}`] ?? 0) + sum
    }
    for (const kind of process.getActiveResourcesInfo())
      if (kind === 'Timeout' || kind === 'Immediate') sums[kind] = (sums[kind] ?? 0) + 1
    return sums
  }
  const asked = () => {
    try {
      return readFileSync(`${directory}/ask`, 'utf8')
    } catch {
      return ''
    }
  }
  let answered = asked()
  setInterval(async () => {
    const word = asked()
    if (word === answered) return
    answered = word
    for (let round = 0; round < 3; round += 1) {
      collect()
      await new Promise(done => setTimeout(done, 50))
    }
    appendFileSync(`${directory}/held.jsonl`, `${JSON.stringify({ word, role, held: held() })}\n`)
  }, 200).unref()
}
