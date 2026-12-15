// What a checker reads with: the state of a run as its person sees it. A checker is a function of the data
// repository; it is given { d, task, ask, sleep, page, workspace, said, history } and answers verdict(facts).
// Nothing here knows a task, a point, a port or a category by name: a checker names what its task is about.

/** The verdict of named facts: it passes when every fact is true, and says which were not. */
export function verdict(facts) {
  return { pass: Object.values(facts).every(fact => fact === true), facts }
}

const body = got => (got.json?.outcome === 'succeeded' ? got.json.body : undefined)

/** Every asset of one category the tenant holds that did not come with the release. */
export async function held(d, category) {
  const items = []
  for (let after = null, pages = 0; pages < 50; pages += 1) {
    const page = body(await d.call('assets/v1', 'list-assets', { category, after, limit: 100 }))
    if (page === undefined) return undefined
    items.push(...page.items)
    if (page.next === null) break
    after = page.next
  }
  return items.filter(item => item.origin !== 'official')
}

/** The categories as the person lists them, each with how one is created. */
export async function categories(d) {
  const page = body(
    await d.call('assets/v1', 'list-categories', { after: null, limit: 100 }, { plain: true }),
  )
  return page?.items ?? []
}

/** Everything the tenant holds that did not come with the release, by category. */
export async function everyHeld(d) {
  const all = {}
  for (const { category } of await categories(d)) {
    const items = await held(d, category)
    if (items !== undefined && items.length > 0) all[category] = items
  }
  return all
}

/** One asset whole: its listing, its standing and its content. */
export async function described(d, category, name) {
  return body(await d.call('assets/v1', 'describe-asset', { category, name }))
}

/** Whether one held asset is enabled and is the one in use. */
export const inUse = one => one?.item?.enabled === true && one?.standing?.kind === 'selected'

/** The plugins one side is to load now, each with its manifest read. */
export async function wanted(d, side) {
  const plugins = body(await d.call('plugin/v1', 'list-wanted', { side }))?.plugins ?? []
  return plugins.map(plugin => ({ ...plugin, manifest: JSON.parse(plugin.manifest) }))
}

/** What the connected clients reported of the plugins they loaded. */
export async function reports(d) {
  return body(await d.call('plugin/v1', 'list-reports', {}))?.clients ?? []
}

/**
 * The members of every asset of `category` the tenant holds that did not come with the release and that a side
 * is to load, each with its side and the name of what carries it.
 */
export async function members(d, category) {
  const mine = new Set(((await held(d, category)) ?? []).map(item => item.name))
  const out = []
  for (const side of ['server', 'client'])
    for (const plugin of await wanted(d, side))
      if (mine.has(plugin.name))
        for (const member of plugin.manifest[side]?.members ?? [])
          out.push({
            side,
            plugin: plugin.name,
            needs: plugin.manifest[side]?.needs ?? [],
            ...member,
          })
  return out
}

/** One operation of a protocol a plugin serves, as the person: the answer's body, or why there is none. */
export function served(d, protocol, operation, given = {}) {
  const done = d.omne(['call', protocol, operation, '--body', JSON.stringify(given)])
  try {
    return { ok: done.status === 0, body: JSON.parse(done.stdout) }
  } catch {
    return { ok: false, said: `${done.stdout}${done.stderr}`.trim() }
  }
}

/** The protocols the tenant's plugins serve, as `omne call` names them when asked for one that is not there. */
export function servedProtocols(d) {
  const said = d.omne(['call', 'no-such-protocol/v1', 'x']).stderr
  const listed = said.match(/it has (.*)$/mu)?.[1] ?? 'none'
  return listed === 'none' ? [] : listed.split(/,\s*|\s+and\s+/u).map(name => name.trim())
}

const plain = value => {
  if (value === null || typeof value !== 'object') return value
  if (value.kind === 'object')
    return Object.fromEntries((value.entries ?? []).map(e => [e.key, plain(e.value)]))
  if (value.kind === 'array') return (value.items ?? value.values ?? []).map(plain)
  return 'value' in value ? value.value : value
}

/**
 * The tool calls of a history in order: the tool, what it was given as plain data, and the text that came back.
 * A tool that is not resident is run through another tool, which is given its name: `tool` is then the tool run,
 * `via` the tool that ran it, and `given` what the tool run was given.
 */
export function callsOf(entries) {
  const calls = new Map()
  for (const entry of entries) {
    const blocks = entry.payload?.message?.blocks ?? []
    if (entry.kind === 'message.assistant')
      for (const block of blocks.filter(each => each.kind === 'tool_call')) {
        const given = plain(block.arguments)
        const inner = given?.params
        const ran = typeof inner?.name === 'string' && 'arguments' in inner
        calls.set(
          block.callId,
          ran
            ? { tool: inner.name, via: block.name, given: inner.arguments, back: '' }
            : { tool: block.name, given, back: '' },
        )
      }
    if (entry.kind !== 'message.tool') continue
    let from
    for (const block of blocks) {
      if (block.kind === 'tool_result') from = calls.get(block.callId)
      else if (from !== undefined && typeof block.text === 'string') from.back += block.text
    }
  }
  return [...calls.values()]
}

/** Everything the assistant said to the person in a history, joined. */
export function saidIn(entries) {
  return entries
    .filter(entry => entry.kind === 'message.assistant')
    .flatMap(entry => entry.payload?.message?.blocks ?? [])
    .filter(block => block.kind === 'text')
    .map(block => block.text)
    .join('\n')
}

/** The names of the assets of `category` that came with the release: one outside this set was made by the tenant. */
export async function official(d, category) {
  const items = []
  for (let after = null, pages = 0; pages < 50; pages += 1) {
    const page = body(await d.call('assets/v1', 'list-assets', { category, after, limit: 100 }))
    if (page === undefined) break
    items.push(...page.items)
    if (page.next === null) break
    after = page.next
  }
  return new Set(items.filter(item => item.origin === 'official').map(item => item.name))
}

/** Whether every one of `needles` is in `text`, whatever the case and the spaces between. */
export function has(text, ...needles) {
  const flat = String(text).toLowerCase().replace(/\s+/gu, ' ')
  return needles.every(needle => flat.includes(String(needle).toLowerCase().replace(/\s+/gu, ' ')))
}
