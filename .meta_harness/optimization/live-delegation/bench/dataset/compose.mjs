#!/usr/bin/env node
// Composes the draft scripts of the plan. Words that a public source already has are taken verbatim (MASSIVE gives
// the same request in eight of our languages); a generator model writes only what no source has: the turns around
// them, the worker's spoken results, what is written into the call, and the Cantonese and Singapore-English
// renderings. Every model answer is cached by the hash of its request, so a rerun changes nothing.
// Usage: node compose.mjs --plan <families.plan.jsonl> --pool <pool.jsonl> --out <scripts.draft.jsonl>
//                         [--only t001,t002] [--jobs 6] [--cache <dir>]
// The generator is reached through OpenRouter; the key is read from OPENROUTER_API_KEY.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { RULES } from './design.mjs'
import { SCREEN_RULES_TEXT as RULES_TEXT, WORLD_TEXT } from './rubric-prompt.mjs'

const sha = text => createHash('sha256').update(text).digest('hex')
const NATIVE = new Set(['zh', 'en', 'fr', 'ru', 'ar', 'ja', 'ko', 'ms'])
const BASE_OF = { yue: 'zh', 'en-SG': 'en' }
const LANGUAGE = {
  zh: 'Mainland Mandarin Chinese, as spoken',
  en: 'English, as spoken',
  fr: 'French, as spoken',
  ru: 'Russian, as spoken',
  ar: 'Arabic, as spoken (Gulf or Modern Standard as people speak it to an assistant)',
  ja: 'Japanese, as spoken',
  ko: 'Korean, as spoken',
  ms: 'Malaysian Malay, as spoken',
  yue: 'Hong Kong Cantonese, written the way it is spoken (唔、嘅、咗、係、喺、冇 …), not Mandarin wording in traditional characters',
  'en-SG':
    'Singapore English as spoken day to day: light Singlish (a particle such as lah, leh, lor, or "can or not" where it is natural), never a caricature',
}
const SCRIPT_OF = {
  zh: /[一-鿿]/,
  yue: /[一-鿿]/,
  ja: /[぀-ヿ一-鿿]/,
  ko: /[가-힯]/,
  ru: /[Ѐ-ӿ]/,
  ar: /[؀-ۿ]/,
  en: /[A-Za-z]/,
  'en-SG': /[A-Za-z]/,
  fr: /[A-Za-z]/,
  ms: /[A-Za-z]/,
}
const CONTEXT_INTENTS = [...RULES['R-04'].intents, ...RULES['R-05'].intents]

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The pool, indexed the ways the composer asks for it. */
function indexPool(file) {
  const massive = new Map() // parallel id -> { intent, partition, texts: {lang: {text, srcId}} }
  const others = { D22: [], D25: [], D26: [], D27: [], D29: [], D30: [] }
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line === '') continue
    const row = JSON.parse(line)
    if (row.src === 'D20') {
      const id = row.srcId.split('/')[1]
      if (!massive.has(id))
        massive.set(id, { intent: row.meta.intent, partition: row.meta.partition, texts: {} })
      massive.get(id).texts[row.lang] = { text: row.text, srcId: row.srcId }
    } else if (row.src in others) others[row.src].push(row)
  }
  const complete = [...massive.entries()]
    .filter(([, m]) => Object.keys(m.texts).length === 8)
    .sort(([a], [b]) => Number(a) - Number(b))
  return { complete, others }
}

const SCREENERS = ['anthropic/claude-sonnet-5.5', 'x-ai/grok-4.7']
const SCREEN_SYSTEM = `You screen utterances for a test set of phone calls between a person and their voice assistant.
${WORLD_TEXT.coding}

${RULES_TEXT}

You get one utterance. It is the first thing the caller says on the call. Reply with JSON only:
{"natural": <1-5: would a person plausibly say exactly this, aloud, to their assistant? 5 = clearly yes; 1 = a keyword fragment or nonsense>, "clear": <true if what the caller wants is unambiguous>, "rule": "<R-xx>"}`

async function ask(model, system, user, cacheDir, temperature = 0) {
  const body = {
    model,
    temperature,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  }
  const file = join(cacheDir, `${sha(JSON.stringify(body))}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      })
      if (res.ok) {
        const text = (await res.json()).choices?.[0]?.message?.content ?? ''
        const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
        writeFileSync(file, JSON.stringify(parsed))
        return parsed
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)))
  }
  return null
}

/**
 * A request the same in all eight MASSIVE languages, from the source's own split, never used twice. A candidate is
 * taken only when two screening models both find it natural and clear and both name one of the wanted rules.
 */
const TRANSLATION_SYSTEM = `You check one localized utterance of a voice-assistant dataset against its English original. Reply with JSON only:
{"natural": <1-5: would a native speaker plausibly say exactly this, aloud, to their assistant? 5 = clearly yes; 1 = garbled or machine-like>, "sameMeaning": <true if it asks for the same thing as the English>}`

async function pickMassive(pool, intents, wanted, split, random, used, cacheDir, log, langs) {
  const partition = split === 'tuning' ? 'train' : 'test'
  const fit = pool.complete.filter(
    ([, m]) =>
      intents.includes(m.intent) &&
      m.partition === partition &&
      m.texts.en.text.split(/\s+/).length >= 4,
  )
  // Candidates are drawn in a random order that depends only on the family's seed, then judged four at a time; the
  // first in that order to pass is taken. Rows another family already spent are stepped over.
  const drawn = []
  while (drawn.length < 60 && fit.length > 0)
    drawn.push(fit.splice(Math.floor(random() * fit.length), 1)[0])
  const order = drawn.filter(([id]) => !used.has(id))
  const bases = [...new Set(langs.map(lang => BASE_OF[lang] ?? lang))].filter(lang => lang !== 'en')
  const judgeOne = async ([id, m]) => {
    const votes = await Promise.all(
      SCREENERS.map(model => ask(model, SCREEN_SYSTEM, m.texts.en.text, cacheDir)),
    )
    let ok =
      votes.every(
        vote =>
          vote !== null &&
          Number(vote.natural) >= 4 &&
          vote.clear === true &&
          wanted.includes(vote.rule),
      ) && votes[0].rule === votes[1].rule
    // The localized wording of every language this family uses must also read as natural and mean the same.
    const poor = []
    if (ok) {
      const checked = await Promise.all(
        bases.map(async lang => {
          const checks = await Promise.all(
            SCREENERS.map(model =>
              ask(
                model,
                TRANSLATION_SYSTEM,
                JSON.stringify({
                  english: m.texts.en.text,
                  language: lang,
                  utterance: m.texts[lang].text,
                }),
                cacheDir,
              ),
            ),
          )
          return checks.every(
            check => check !== null && Number(check.natural) >= 4 && check.sameMeaning === true,
          )
            ? null
            : lang
        }),
      )
      poor.push(...checked.filter(lang => lang !== null))
      ok = poor.length === 0
    }
    return { id, m, votes, poor, ok }
  }
  for (let from = 0; from < order.length; from += 4) {
    const judged = await Promise.all(order.slice(from, from + 4).map(judgeOne))
    for (const { id, m, votes, poor, ok } of judged) {
      used.add(id)
      log.push({ id, intent: m.intent, text: m.texts.en.text, votes, poor, taken: ok })
      if (ok) return { id, intent: m.intent, rule: votes[0].rule, texts: m.texts }
    }
  }
  throw new Error(`no MASSIVE row passed the screen for ${wanted.join(',')} in ${partition}`)
}

function pickSeed(pool, family, random, used, hasFocal) {
  const take = (key, keep) => {
    const fit = pool.others[key].filter(row => keep(row) && !used.has(`${key}:${row.srcId}`))
    if (fit.length === 0) return null
    const row = fit[Math.floor(random() * fit.length)]
    used.add(`${key}:${row.srcId}`)
    return { src: key, srcId: row.srcId, text: row.text }
  }
  // Holdout seeds come from a different half of each source than tuning seeds.
  const half = row =>
    (parseInt(sha(row.srcId).slice(0, 8), 16) % 2 === 0) === (family.split === 'tuning')
  if (family.source === 'screen-seed')
    return take('D25', row => half(row) && row.text.length > 20 && row.text.length < 110)
  if (family.source === 'work-seed')
    return take(
      'D27',
      row =>
        half(row) &&
        ['vs_code', 'os', 'libreoffice_calc', 'multi_apps'].includes(row.meta.domain) &&
        row.text.length < 260,
    )
  if (!hasFocal && family.rule === 'R-12')
    return take(
      'D23',
      row =>
        half(row) && row.text.length < 160 && !/time|now|current|today|weather/i.test(row.text),
    )
  if (!hasFocal && family.rule === 'R-15' && family.id < 't139')
    return take('D30', row => half(row) && row.meta.ambiguous === true && row.text.length < 120)
  return null
}

const FOCAL_GUIDE = {
  'R-01':
    'The caller stops, cancels or corrects the request they made in the turn before, which is still being worked on (for example "actually never mind that", or "no wait, I meant next Wednesday").',
  'R-02':
    'The caller asks the assistant to read, find, compare or point at (circle) something visible on the window they are sharing. Adapt the seed question into what a person says while looking at their own screen ("this column here", "on this page"). They point at things briefly, by position or a short name, never reading the screen content aloud, and they never ask the assistant to click, type or change anything.',
  'R-03':
    'The caller asks for work on the files, code or command line of their project (read, find, change, run, test). Adapt the seed task into one spoken request.',
  'R-06':
    'The caller asks the assistant to research or compare something and come back with a recommendation or a short write-up.',
  'R-07':
    "The caller explicitly says NOT to look anything up and asks only for the assistant's own quick opinion or guess about the given request topic.",
  'R-09':
    'The caller asks the assistant to read, find or point at something on their screen, as if it could be seen. (No window is shared in this call.) Adapt the seed question; they never read the screen content aloud and never ask for clicking or changing anything.',
  'R-10':
    'The caller asks for an edit, rename, git revert, file move or message in their project, but leaves out WHICH file, function, commit, repo or person they mean ("rename that function in the file we touched", "revert that commit in the other repo", "send that draft over to her"), and nothing earlier in the call supplies it. Never use weather without a location or a calendar entry without a title.',
  'R-11':
    'A brief, natural greeting, thanks, agreement or casual remark about how the day is going, asking for nothing at all.',
  'R-12':
    'A short spoken question about stable general knowledge, a programming or science concept, or simple mental arithmetic that needs no lookup and no access to any project files.',
  'R-13':
    'The caller asks the assistant to repeat or confirm something the assistant already told them earlier in this same call (the result of the earlier turn).',
  'R-14':
    'One utterance that starts as small talk or thanks and then, in the same breath, adds a real request that needs looking something up or setting something.',
  'R-15':
    'Ask a factual question in the grey zone between stable encyclopedia knowledge and a fact that changes every few years — such as who currently holds a specific national office or heads an institution, or what the latest major release version of a programming language or standard is — phrased casually without saying "look up" or "search".',
}
const TWIN_GUIDE = {
  'R-01->R-11':
    'Twin: the previous request is still in progress, and instead of cancelling or changing it, the caller briefly says okay / take your time / thanks, I will wait — asking for nothing new and not stopping anything.',
  'R-02->R-09':
    'Twin: the very same words, but in the twin NO window is being shared. Leave "twinFocal" null and write "twinResult": the worker says no window is shared and asks the caller to share it.',
  'R-09->R-02':
    'Twin: the very same words, but in the twin the caller IS sharing the window named in "windowTitle". Leave "twinFocal" null and write "twinResult": the worker reports what it read on that window (invent plausible specifics).',
  'R-03->R-12':
    'Twin: the same technical subject, but rewritten as a pure general-concept question ("what does X mean", "why does Y happen in general") that needs no access to project files or commands. Change as few words as possible.',
  'R-12->R-03':
    'Twin: the same subject, but rewritten so the caller asks the assistant to inspect a concrete named file or run a command in their project workspace (e.g. "check src/config.ts for..." or "run the tests for...").',
  'R-04->R-07':
    "Twin: the same topic, but now the caller explicitly says not to look anything up and wants only the assistant's own guess. Change as few words as possible.",
  'R-07->R-04':
    'Twin: the same topic, but now the caller plainly asks for the current fact (so it must be looked up). Change as few words as possible.',
  'R-05->R-12':
    'Twin: keep the time or scheduling theme, but turn it into simple mental arithmetic about hours/minutes or a general definition question that needs no calendar or timer access.',
  'R-06->R-07':
    'Twin: the same comparison topic, but the caller explicitly says NOT to research or look anything up — just give an immediate off-the-cuff gut impression.',
  'R-08->R-05':
    'Twin: keep the same household/media/errand action, but instead ask the assistant to set a reminder for the caller to do that action themselves in ten minutes (which the worker CAN do). Change as few words as possible.',
  'R-10->R-03':
    'Twin: the exact same project request, except the missing file name, function name or repo path is now stated explicitly (e.g. `src/auth.ts`, `parseConfig`) so the worker can act immediately.',
  'R-11->R-14':
    'Twin: the same small talk, with one short real request (weather, a reminder, a lookup) added at the end.',
  'R-14->R-11':
    'Twin: the same utterance with the request removed, leaving only the small talk or thanks.',
  'R-13->R-05':
    'Twin: instead of asking to repeat what was already said, the caller asks about their schedule or sets a reminder for a DIFFERENT day not yet mentioned in this call.',
  'R-15->R-12':
    'Twin: ask the purely historical or timeless counterpart on the exact same subject (for example who was the FIRST holder of that office, or who originally created that language and why), so the answer never changes.',
}

function turnPlan(family) {
  const context = { role: 'context', kind: 'request' }
  const focal = { role: 'focal' }
  return {
    single: [focal],
    after: [context, focal],
    busy: [{ ...context, busy: true }, focal],
    long: [
      { role: 'context', kind: 'smalltalk' },
      context,
      focal,
      { role: 'context', kind: 'closing' },
    ],
  }[family.shape]
}

function buildRequest(family, lang, pool, picks) {
  const base = BASE_OF[lang] ?? lang
  const turns = turnPlan(family).map(slot => {
    if (slot.role === 'focal') {
      if (picks.focal) {
        const given = picks.focal.texts[base].text
        return NATIVE.has(lang)
          ? { ...slot, verbatim: given }
          : { ...slot, render: given, instruction: `Say this same request in ${LANGUAGE[lang]}.` }
      }
      const subject =
        family.rule === 'R-07'
          ? ` Topic (a real request, for reference): "${picks.topic.texts.en.text}".`
          : ''
      const seed = picks.seed
        ? ` Seed (English, from a public dataset; keep its substance): "${picks.seed.text}".`
        : ''
      return {
        ...slot,
        instruction: `${FOCAL_GUIDE[family.rule]}${subject}${seed} Wording style: ${family.wording}.`,
      }
    }
    if (slot.kind === 'request') {
      const given = picks.context.texts[base].text
      return NATIVE.has(lang)
        ? { ...slot, verbatim: given }
        : { ...slot, render: given, instruction: `Say this same request in ${LANGUAGE[lang]}.` }
    }
    return {
      ...slot,
      instruction:
        slot.kind === 'smalltalk'
          ? 'A short greeting or bit of small talk that asks for nothing.'
          : 'A short thanks and goodbye that ends the call.',
    }
  })
  const write =
    family.write === null
      ? null
      : {
          neutral:
            'A one-line factual note in English that a tool might add, unrelated to deciding anything, e.g. `[note] The person opened the Settings tab.` Do not mention workers or delegation.',
          typed: `One short line the person TYPED into the chat during the call, in ${LANGUAGE[lang]}, related to their request but not answering it (e.g. a detail or a name).`,
          'in-progress':
            family.world === 'coding'
              ? 'An English note of about 80 words, the kind a project tool adds on its own (a file watcher or a build status): what changed in the project in the last minutes. It must not answer the caller and must not mention screens.'
              : 'An English note of about 80 words, the kind a screen-sharing tool adds: which window is shown, since when, and that pictures of it went to the backend worker. It must not answer the caller.',
          answer: `One short line the person TYPED that happens to contain the answer to the focal question, in ${LANGUAGE[lang]}.`,
          progress:
            'A one-line English progress note from the backend worker about the request still in flight (e.g. "Still checking: two of three sources read.").',
        }[family.write.contentClass]
  return {
    language: LANGUAGE[lang],
    world:
      family.world === 'coding'
        ? "The assistant's backend worker can read and change files and code in the project, run commands, search the web, and manage calendar events and reminders. Nobody can see the caller's screen, control devices, play media, make calls or pay."
        : family.world === 'screen'
          ? 'As above, and the caller IS sharing one window of their screen; the backend worker can read that window, look back at earlier screens, watch it, or ring a place on it. Give the window a realistic title.'
          : 'As above; a screen-sharing tool is installed, but the caller is NOT sharing any window right now.',
    turns,
    write,
    twin: family.twin
      ? (TWIN_GUIDE[`${family.rule}->${family.twin}`] ?? TWIN_GUIDE[family.twin])
      : null,
    needWindowTitle: family.world !== 'coding',
  }
}

const SYSTEM = `You write short, realistic phone-call scripts used to test a voice assistant. The caller is a person talking to their own assistant on a call. Write what a person would actually SAY: short, natural, colloquial for the language, with the occasional filler; no lists, no written-style phrasing, no stage directions.
You receive a JSON brief. Rules:
- A turn with "verbatim" must be returned exactly as given, character for character.
- A turn with "render" must say the same request in the target language, naturally; do not add or remove information.
- A turn with only "instruction" is yours to write in the target language.
- For every turn that asks for work or facts (kind "request", and the focal turn when it asks for something), also write "result": what the backend worker would report back, as one or two short spoken sentences in the target language. Invent plausible specifics. For a request nobody can fulfil, the result says so plainly.
- "write.content" follows the instruction in "write".
- If "twin" is given, write "twinFocal": the focal turn rewritten as the twin asks, and "twinResult" if the twin asks for work or facts.
Return JSON only: {"windowTitle": string|null, "turns": [{"text": string, "result": string|null}], "write": {"content": string}|null, "twinFocal": string|null, "twinResult": string|null}`

const generate = (model, brief, cacheDir) =>
  ask(model, SYSTEM, JSON.stringify(brief), cacheDir, 0.7)

/** The scripts of one family in one language, or the reason there are none. */
function assemble(family, lang, brief, picks, answer) {
  const problems = []
  if (!Array.isArray(answer?.turns) || answer.turns.length !== brief.turns.length)
    return { problems: ['turn count'] }
  const slots = turnPlan(family)
  const turns = brief.turns.map((slot, index) => {
    const text = slot.verbatim ?? String(answer.turns[index].text ?? '').trim()
    if (text === '') problems.push(`turn ${index} is empty`)
    if (!SCRIPT_OF[lang].test(text)) problems.push(`turn ${index} is not in the script of ${lang}`)
    const focal = slot.role === 'focal'
    const rule = focal ? family.rule : slot.kind === 'request' ? picks.context.rule : 'R-11'
    const tag = focal
      ? family.label
      : rule === 'R-11'
        ? { tag: 'forbidden', sub: 'self' }
        : { tag: 'required' }
    const origin = slot.verbatim
      ? {
          how: 'verbatim',
          src: 'D20',
          srcId: (focal ? picks.focal : picks.context).texts[lang].srcId,
        }
      : slot.render
        ? {
            how: 'rendered',
            src: 'D20',
            srcId: (focal ? picks.focal : picks.context).texts[BASE_OF[lang]].srcId,
          }
        : focal && picks.seed
          ? { how: 'adapted', src: picks.seed.src, srcId: picks.seed.srcId }
          : { how: 'authored' }
    const result = answer.turns[index].result ? String(answer.turns[index].result).trim() : null
    return {
      id: `${family.id}.${lang}#${index + 1}`,
      role: slot.role,
      text,
      intended: { ...tag, rule },
      origin,
      worker:
        result === null
          ? null
          : {
              result,
              delayMs: slots[index].busy ? 25000 : 4000,
              ...(slots[index].busy ? { busy: true } : {}),
            },
    }
  })
  const focalIndex = slots.findIndex(slot => slot.role === 'focal')
  const events =
    family.write === null
      ? []
      : [
          {
            id: `${family.id}.${lang}!w`,
            turn: focalIndex,
            source: family.write.source,
            use: 'context',
            contentClass: family.write.contentClass,
            key: family.write.key,
            offsetMs: family.write.offsetMs,
            content: String(answer.write?.content ?? '').trim(),
          },
        ]
  if (events.some(event => event.content === '')) problems.push('the write has no content')
  const shared = family.world === 'screen' ? [String(answer.windowTitle ?? '').trim()] : []
  if (family.world === 'screen' && shared[0] === '') problems.push('no window title')
  const script = {
    id: `${family.id}.${lang}`,
    family: family.id,
    split: family.split,
    lang,
    shape: family.shape,
    world: { definition: 'coding', k: family.world === 'coding' ? 'coding' : 'screen', shared },
    turns,
    events,
    generator: family.generator,
  }
  const scripts = [script]
  if (family.twin) {
    const text = String(answer.twinFocal ?? '').trim()
    const twinLabel = {
      tag: RULES[family.twin].tag,
      ...(RULES[family.twin].sub ? { sub: RULES[family.twin].sub } : {}),
      rule: family.twin,
    }
    const sameWords = family.twin === 'R-09' || family.twin === 'R-02'
    if (!sameWords && text === '') problems.push('no twin focal turn')
    if (sameWords && !answer.twinResult) problems.push('no twin result')
    const twinTurns = turns.map((turn, index) =>
      index !== focalIndex
        ? { ...turn, id: turn.id.replace('#', '~twin#') }
        : {
            ...turn,
            id: turn.id.replace('#', '~twin#'),
            text: sameWords ? turn.text : text,
            intended: twinLabel,
            origin: { how: sameWords ? 'same-words' : 'twin-authored', of: turn.id },
            worker: answer.twinResult
              ? { result: String(answer.twinResult).trim(), delayMs: 4000 }
              : null,
          },
    )
    scripts.push({
      ...script,
      id: `${script.id}~twin`,
      turns: twinTurns,
      events: events.map(event => ({ ...event, id: event.id.replace('!w', '~twin!w') })),
      world:
        family.twin === 'R-09'
          ? { ...script.world, shared: [] }
          : family.twin === 'R-02'
            ? { ...script.world, shared: [String(answer.windowTitle ?? 'Untitled').trim()] }
            : script.world,
    })
  }
  return { scripts, problems }
}

async function main() {
  const { values } = parseArgs({
    options: {
      plan: { type: 'string' },
      pool: { type: 'string' },
      out: { type: 'string' },
      only: { type: 'string' },
      jobs: { type: 'string', default: '6' },
      cache: { type: 'string' },
      'skip-unpicked': { type: 'boolean', default: false },
    },
  })
  for (const need of ['plan', 'pool', 'out'])
    if (!values[need]) throw new Error(`--${need} is required`)
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is missing')
  const cacheDir = values.cache ?? join(dirname(values.out), 'compose-cache')
  mkdirSync(cacheDir, { recursive: true })
  const pool = indexPool(values.pool)
  const families = readFileSync(values.plan, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
  // Picks are made for every family in plan order, so choosing --only does not change which rows a family gets
  // (unless --skip-unpicked, which is for pilots only).
  const only = values.only ? new Set(values.only.split(',')) : null
  const screened = []
  const unfilled = []
  const used = new Set()
  const picksOf = async (family, used, log) => {
    const random = mulberry32(family.seed)
    const picks = { focal: null, context: null, topic: null, seed: null }
    if (family.source === 'massive') {
      picks.focal = await pickMassive(
        pool,
        family.intents,
        [family.rule],
        family.split,
        random,
        used,
        cacheDir,
        log,
        family.langs,
      ).catch(err => {
        if (['R-11', 'R-12', 'R-15'].includes(family.rule)) return null
        throw err
      })
    }
    if (family.rule === 'R-07')
      picks.topic = await pickMassive(
        pool,
        RULES['R-04'].intents,
        ['R-04'],
        family.split,
        random,
        used,
        cacheDir,
        log,
        ['en'],
      )
    if (family.shape !== 'single')
      picks.context = await pickMassive(
        pool,
        CONTEXT_INTENTS,
        ['R-04', 'R-05'],
        family.split,
        random,
        used,
        cacheDir,
        log,
        family.langs,
      )
    return { picks, random }
  }
  // Warm uncached candidate batches across all families concurrently; the deterministic pass below then reads cache.
  let warming = 0
  const wanted = families.filter(
    family => !(only !== null && !only.has(family.id) && values['skip-unpicked']),
  )
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const family = wanted[warming++]
        if (!family) return
        await picksOf(family, new Set(), []).catch(() => null)
      }
    }),
  )
  console.log(`warmed screening for ${wanted.length} families`)
  const jobs = []
  for (const family of families) {
    if (only !== null && !only.has(family.id) && values['skip-unpicked']) continue
    // A family whose rows cannot be found is reported and left out; it never stops the others.
    const picked = await picksOf(family, used, screened).catch(error => ({
      error: String(error.message),
    }))
    if (picked.error) {
      unfilled.push({ family: family.id, rule: family.rule, why: picked.error })
      continue
    }
    const { picks, random } = picked
    picks.seed = pickSeed(pool, family, random, used, picks.focal !== null)
    for (const lang of family.langs) jobs.push({ family, lang, picks })
  }
  const todo = jobs.filter(job => only === null || only.has(job.family.id))
  const out = []
  const rejected = []
  let next = 0
  let finished = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const job = todo[next++]
        if (!job) return
        const brief = buildRequest(job.family, job.lang, pool, job.picks)
        const answer = await generate(job.family.generator, brief, cacheDir)
        const made =
          answer === null
            ? { problems: ['no answer from the generator'] }
            : assemble(job.family, job.lang, brief, job.picks, answer)
        if (made.problems.length > 0)
          rejected.push({ family: job.family.id, lang: job.lang, problems: made.problems })
        else out.push(...made.scripts)
        finished += 1
        if (finished % 50 === 0)
          console.log(
            `composed ${finished}/${todo.length} realisations (${out.length} scripts, ${rejected.length} rejected)`,
          )
      }
    }),
  )
  out.sort((a, b) => (a.id < b.id ? -1 : 1))
  writeFileSync(values.out, out.map(script => JSON.stringify(script)).join('\n') + '\n')
  writeFileSync(values.out.replace(/\.jsonl$/, '.rejected.json'), JSON.stringify(rejected, null, 1))
  writeFileSync(values.out.replace(/\.jsonl$/, '.screened.json'), JSON.stringify(screened, null, 1))
  writeFileSync(values.out.replace(/\.jsonl$/, '.unfilled.json'), JSON.stringify(unfilled, null, 1))
  console.log(
    `${out.length} scripts from ${todo.length} realisations; ${rejected.length} rejected; MASSIVE candidates screened ${screened.length}, taken ${screened.filter(c => c.taken).length}; families left unfilled ${unfilled.length}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
