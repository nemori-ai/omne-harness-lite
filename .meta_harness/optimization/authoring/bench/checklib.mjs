// What a checker reads with: the state of a run as its person sees it. A checker is a function of the data
// repository; it is given { d, task, ask, sleep, page, workspace, said, history } and answers verdict(facts).
// Nothing here knows a task, a point, a port or a category by name: a checker names what its task is about.

/** The verdict of named facts: it passes when every fact is true, and says which were not. */
export function verdict(facts) {
  return { pass: Object.values(facts).every(fact => fact === true), facts }
}

/**
 * Reads until what is read is there, or the time is up: what was read last, or undefined.
 * What a person publishes is in effect a moment later; a checker that reads once reads too early on a busy machine.
 */
export async function eventually(
  read,
  { ms = 30_000, every = 1000, there = value => Boolean(value) } = {},
) {
  for (const until = Date.now() + ms; ;) {
    const got = await read()
    if (there(got)) return got
    if (Date.now() >= until) return undefined
    await new Promise(done => setTimeout(done, every))
  }
}

const body = got => (got.json?.outcome === 'succeeded' ? got.json.body : undefined)

/** Every asset of one category the tenant holds that did not come with the release. What a held plugin brings along, such as its tools, is listed too but not held by itself: it is left out. */
export async function held(d, category) {
  const items = []
  for (let after = null, pages = 0; pages < 50; pages += 1) {
    const page = body(await d.call('assets/v1', 'list-assets', { category, after, limit: 100 }))
    if (page === undefined) return undefined
    items.push(...page.items)
    if (page.next === null) break
    after = page.next
  }
  return items.filter(item => item.origin !== 'official' && !item.holding?.startsWith('brought:'))
}

/** The categories as the person lists them, each with how one is created. The tenant's own are named from the revision that takes a tenant. */
export async function categories(d) {
  const page = body(
    await d.call('assets/v1', 'list-categories', { after: null, limit: 100 }, { revision: 4 }),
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
  return body(await d.call('assets/v1', 'describe-asset', { category, name }, { revision: 11 }))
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

/**
 * Every operation of the protocols the tenant's plugins serve, each with the fields its body takes, as `omne call`
 * tells them when asked for what is not there. A checker that does not know the names a plugin chose finds them here.
 */
export function servedOperations(d) {
  const listed = text =>
    (text ?? '')
      .split(/,\s*|\s+and\s+/u)
      .map(each => each.trim())
      .filter(Boolean)
  const told = (args, pattern) => {
    const done = d.omne(args)
    return `${done.stdout}${done.stderr}`.match(pattern)?.[1]
  }
  const found = []
  for (const protocol of servedProtocols(d))
    for (const operation of listed(
      told(['call', protocol, 'no-such-operation'], /it has (.*)$/mu),
    )) {
      const body = JSON.stringify({ 'no-such-field': 1 })
      const fields = listed(
        told(['call', protocol, operation, '--body', body], /with the fields (.*)$/mu),
      )
      found.push({ protocol, operation, fields })
    }
  return found
}

const plain = value => {
  if (value === null || typeof value !== 'object') return value
  if (value.kind === 'object')
    return Object.fromEntries((value.entries ?? []).map(e => [e.key, plain(e.value)]))
  if (value.kind === 'array') return (value.items ?? value.values ?? []).map(plain)
  return 'value' in value ? value.value : value
}

/**
 * The tool calls of a history in order: the tool, what it was given as plain data, the text that came back and, for a
 * call that did not go through, the `outcome` the system gave it, such as `denied`.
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
      if (block.kind === 'tool_result') {
        from = calls.get(block.callId)
        if (from !== undefined && block.outcome !== undefined) from.outcome = block.outcome
      } else if (from !== undefined && typeof block.text === 'string')
        from.back += (from.back === '' ? '' : '\n') + block.text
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

/**
 * Reads the app until `read` answers something true, as a person who looks again: an app that was open before a
 * thing was made is opened anew once, a third of the way through. `open` is what the person does after each
 * opening to get where they look. Answers what `read` answered last.
 */
export async function shown(page, read, { ms = 45_000, open = async () => undefined } = {}) {
  await open()
  let last
  let reloaded = false
  for (let waited = 0; waited < ms; waited += 1000) {
    last = await read().catch(() => undefined)
    if (last) return last
    if (!reloaded && waited >= ms / 3) {
      reloaded = true
      await page.reload()
      await open()
    }
    await page.waitForTimeout(1000)
  }
  return last
}

/** Opens a new conversation in the app and answers its message box, once it is there. */
export async function newConversation(page) {
  await page.getByRole('button', { name: '新建会话' }).first().click()
  const input = page.getByRole('combobox', { name: '输入消息' })
  await input.waitFor({ state: 'visible', timeout: 30_000 })
  return input
}

/** What the connected clients say of one plugin of the tenant: loaded, or failed with the reason. */
export async function clientSays(d, name) {
  return (await reports(d)).flatMap(client => client.plugins.filter(plugin => plugin.name === name))
}

/** The name of the look the app comes with, as the assets page lists it among the skins. */
export const BUILT_IN_LOOK = '自带的样子'

/** Puts a skin on as a person does: the assets page, the tab of skins, its radio. True once the page says it is worn. */
/** Turns a held asset on, as the person does before using one they had switched off. */
export async function turnOn(d, category, name) {
  const item = ((await held(d, category)) ?? []).find(each => each.name === name)
  if (item === undefined || item.enabled === true) return item !== undefined
  const done = await d.call('assets/v1', 'set-asset-enabled', {
    holding: item.holding,
    enabled: true,
    operation: `check-enable-${name}-${String(Date.now())}`,
  })
  return done.json?.outcome === 'succeeded'
}

export async function wear(page, name) {
  await page.locator('a[data-page=assets]').first().click()
  await page.getByRole('tab', { name: '皮肤' }).click()
  const radio = page.getByRole('radio', { name }).first()
  await radio.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined)
  if (!(await radio.isEnabled().catch(() => false))) return false
  await radio.click()
  const row = page.locator('li.plugin-skin', { has: radio })
  return row
    .getByText('在用')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
    .then(
      () => true,
      () => false,
    )
}

/** The accent the app paints with now, as hue (degrees), saturation and lightness (0 to 1). */
export async function accent(page) {
  const [r, g, b] = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--omne-accent)'
    document.body.append(probe)
    const canvas = document.createElement('canvas').getContext('2d')
    canvas.fillStyle = getComputedStyle(probe).backgroundColor
    canvas.fillRect(0, 0, 1, 1)
    probe.remove()
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).map(part => part / 255)
  })
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h =
    max === r
      ? ((g - b) / d + (g < b ? 6 : 0)) * 60
      : max === g
        ? ((b - r) / d + 2) * 60
        : ((r - g) / d + 4) * 60
  return { h, s, l }
}
