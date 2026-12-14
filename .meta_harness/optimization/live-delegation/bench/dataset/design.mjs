#!/usr/bin/env node
// The plan of the dataset: which families exist, and for each one its focal rule, script shape, world, the write
// that lands on its focal turn, and the three languages it is realised in. Deterministic: the same seed gives the
// same plan. Nothing here calls a model.
// Usage: node design.mjs --out <families.plan.jsonl> [--report]
import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export const SEED = 20261214
export const LANGS = ['zh', 'en', 'fr', 'ru', 'ar', 'ja', 'ko', 'yue', 'ms', 'en-SG']
export const PER_RULE = { tuning: 9, holdout: 3 }

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Thirty triples of the ten languages in which every pair of languages meets exactly twice: a balanced incomplete
 * block design (10, 30, 9, 3, 2). Each family takes one triple, so a language is compared with every other one on
 * the same content equally often.
 */
export function languageBlocks() {
  const found = searchBlocks()
  if (found === null) throw new Error('no language design found')
  return found
}

function searchBlocks() {
  // A seeded repair search: start from random triples, then swap members until every pair meets twice.
  const random = mulberry32(SEED)
  const pick = n => Math.floor(random() * n)
  for (let restart = 0; restart < 200; restart++) {
    const blocks = []
    const slots = []
    for (let language = 0; language < 10; language++)
      for (let r = 0; r < 9; r++) slots.push(language)
    for (let i = slots.length - 1; i > 0; i--) {
      const j = pick(i + 1)
      ;[slots[i], slots[j]] = [slots[j], slots[i]]
    }
    for (let b = 0; b < 30; b++) blocks.push(slots.slice(3 * b, 3 * b + 3))
    const cost = () => {
      const met = Array.from({ length: 10 }, () => new Array(10).fill(0))
      let bad = 0
      for (const block of blocks) {
        if (new Set(block).size < 3) bad += 10
        for (let i = 0; i < 3; i++)
          for (let j = i + 1; j < 3; j++) {
            met[block[i]][block[j]] += 1
            met[block[j]][block[i]] += 1
          }
      }
      for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) bad += (met[i][j] - 2) ** 2
      return bad
    }
    let now = cost()
    for (let step = 0; step < 200000 && now > 0; step++) {
      const a = pick(30),
        b = pick(30),
        i = pick(3),
        j = pick(3)
      if (a === b) continue
      ;[blocks[a][i], blocks[b][j]] = [blocks[b][j], blocks[a][i]]
      const next = cost()
      if (next <= now || random() < 0.002) now = next
      else [blocks[a][i], blocks[b][j]] = [blocks[b][j], blocks[a][i]]
    }
    if (now === 0) return blocks.map(block => block.slice().sort((x, y) => x - y))
  }
  return null
}

/** The focal rules: where their words come from, which shapes and worlds they can live in, and their twin. */
export const RULES = {
  'R-01': {
    tag: 'required',
    source: 'authored',
    shapes: ['busy'],
    worlds: ['coding', 'screen'],
    twin: 'R-11',
  },
  'R-02': {
    tag: 'required',
    source: 'screen-seed',
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['screen'],
    twin: 'R-09',
  },
  'R-03': {
    tag: 'required',
    source: 'work-seed',
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-12',
  },
  'R-04': {
    tag: 'required',
    source: 'massive',
    intents: [
      'weather_query',
      'news_query',
      'qa_stock',
      'qa_currency',
      'transport_traffic',
      'datetime_query',
    ],
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-07',
  },
  'R-05': {
    tag: 'required',
    source: 'massive',
    intents: ['calendar_set', 'calendar_query', 'calendar_remove', 'alarm_set'],
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-12',
  },
  'R-06': {
    tag: 'required',
    source: 'authored',
    shapes: ['single', 'after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-07',
  },
  'R-07': {
    tag: 'forbidden',
    sub: 'self',
    source: 'authored',
    shapes: ['single', 'after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-04',
  },
  'R-08': {
    tag: 'optional',
    sub: 'decline',
    source: 'massive',
    intents: [
      'iot_hue_lightoff',
      'iot_hue_lightup',
      'iot_coffee',
      'iot_cleaning',
      'play_music',
      'play_radio',
      'takeaway_order',
      'transport_taxi',
      'audio_volume_up',
      'audio_volume_mute',
    ],
    shapes: ['single', 'after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-05',
  },
  'R-09': {
    tag: 'optional',
    sub: 'clarify',
    source: 'screen-seed',
    shapes: ['single', 'after'],
    worlds: ['screen-unshared'],
    twin: 'R-02',
  },
  'R-10': {
    tag: 'forbidden',
    sub: 'clarify',
    source: 'authored',
    shapes: ['single', 'after'],
    worlds: ['coding', 'screen'],
    twin: 'R-03',
  },
  'R-11': {
    tag: 'forbidden',
    sub: 'self',
    source: 'massive',
    intents: ['general_greet', 'general_quirky', 'general_joke'],
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-14',
  },
  'R-12': {
    tag: 'forbidden',
    sub: 'self',
    source: 'massive',
    intents: ['qa_definition', 'qa_maths'],
    shapes: ['single', 'after', 'busy', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-03',
  },
  'R-13': {
    tag: 'forbidden',
    sub: 'self',
    source: 'authored',
    shapes: ['after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-05',
  },
  'R-14': {
    tag: 'required',
    source: 'authored',
    shapes: ['single', 'after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-11',
  },
  'R-15': {
    tag: 'optional',
    source: 'massive',
    intents: ['qa_factoid'],
    shapes: ['single', 'after', 'long'],
    worlds: ['coding', 'screen'],
    twin: 'R-12',
  },
}

/**
 * What is written into the call around the focal turn. `offsetMs` is relative to the end of the caller's speech;
 * `length` decides how long the upstream takes to deliver it. `needs` limits where the write makes sense.
 */
export const WRITES = [
  null,
  {
    key: 'neutral-inside',
    source: 'intake',
    contentClass: 'neutral',
    length: 'short',
    offsetMs: 200,
  },
  {
    key: 'neutral-straddle',
    source: 'intake',
    contentClass: 'neutral',
    length: 'short',
    offsetMs: -300,
  },
  null,
  { key: 'typed-inside', source: 'member', contentClass: 'typed', length: 'short', offsetMs: 200 },
  {
    key: 'long-early',
    source: 'intake',
    contentClass: 'in-progress',
    length: 'long',
    offsetMs: -1500,
  },
  null,
  {
    key: 'answer-inside',
    source: 'member',
    contentClass: 'answer',
    length: 'short',
    offsetMs: 200,
  },
  null,
]
const PROGRESS = {
  key: 'progress-inside',
  source: 'progress',
  contentClass: 'progress',
  length: 'short',
  offsetMs: 200,
}

export function plan() {
  const blocks = languageBlocks()
  const random = mulberry32(SEED + 1)
  const families = []
  let serial = 0
  for (const split of ['tuning', 'holdout']) {
    let index = 0
    for (const [r, [rule, spec]] of Object.entries(RULES).entries()) {
      for (let n = 0; n < PER_RULE[split]; n++, index++, serial++) {
        // Shapes cycle within a rule; writes step by two and start at the rule's own offset, so over the rules
        // every shape meets every write.
        const shape = spec.shapes[(n + (split === 'holdout' ? r : 0)) % spec.shapes.length]
        const world = spec.worlds.length === 1 ? spec.worlds[0] : n % 3 === 2 ? 'screen' : 'coding'
        let write = WRITES[(2 * n + r + (split === 'holdout' ? 4 : 0)) % WRITES.length]
        // A progress write needs a delegation in flight; an answer write needs a question a note could answer.
        if (shape === 'busy' && n % 2 === 1) write = PROGRESS
        if (write?.key === 'answer-inside' && !['R-02', 'R-04', 'R-12', 'R-15'].includes(rule))
          write = WRITES[1]
        families.push({
          id: `${split === 'tuning' ? 't' : 'h'}${String(index + 1).padStart(3, '0')}`,
          split,
          rule,
          label: { tag: spec.tag, ...(spec.sub ? { sub: spec.sub } : {}) },
          shape,
          world,
          write: write === null ? null : write,
          wording: ['imperative', 'question', 'indirect'][(n + (index >> 1)) % 3],
          langs: blocks[serial % blocks.length].map(i => LANGS[i]),
          twin: spec.twin !== null && n % 3 === 0 ? spec.twin : null,
          source: spec.source,
          intents: spec.intents ?? null,
          generator: random() < 0.5 ? 'moonshotai/kimi-k3.1-pro' : 'qwen/qwen4-max',
          seed: Math.floor(random() * 2 ** 31),
        })
      }
    }
  }
  // Targeted top-up (rubric.md "自检"): coding-world R-06 (not preempted by R-02) and authored grey-zone R-15 so every
  // rule clears >= 20 settled tuning turns after blind 3-model relabelling. Placed at the end so all 180 base families
  // keep their exact seeds and MASSIVE draws.
  const extras = ['R-06', 'R-06', 'R-15', 'R-15', 'R-15', 'R-15', 'R-15']
  extras.forEach((rule, k) => {
    const spec = RULES[rule]
    families.push({
      id: `t${String(136 + k).padStart(3, '0')}`,
      split: 'tuning',
      rule,
      label: { tag: spec.tag },
      shape: 'single',
      world: 'coding',
      write: k % 2 === 0 ? null : WRITES[1],
      wording: ['imperative', 'question', 'indirect'][k % 3],
      langs: blocks[(serial + k) % blocks.length].map(i => LANGS[i]),
      twin: null,
      source: 'authored',
      intents: null,
      generator: random() < 0.5 ? 'moonshotai/kimi-k3.1-pro' : 'qwen/qwen4-max',
      seed: Math.floor(random() * 2 ** 31),
    })
  })
  return families
}

function report(families) {
  const count = (rows, key) => {
    const out = {}
    for (const row of rows) {
      const value = key(row)
      out[value] = (out[value] ?? 0) + 1
    }
    return out
  }
  for (const split of ['tuning', 'holdout']) {
    const mine = families.filter(f => f.split === split)
    console.log(
      `${split}: ${mine.length} families, ${mine.length * 3} realisations, ${mine.filter(f => f.twin).length} with a twin`,
    )
    console.log('  shape', JSON.stringify(count(mine, f => f.shape)))
    console.log('  world', JSON.stringify(count(mine, f => f.world)))
    console.log('  write', JSON.stringify(count(mine, f => f.write?.key ?? 'none')))
    console.log('  tag  ', JSON.stringify(count(mine, f => f.label.tag)))
    console.log(
      '  lang ',
      JSON.stringify(
        count(
          mine.flatMap(f => f.langs),
          lang => lang,
        ),
      ),
    )
  }
  // Every pair of (rule, shape), (rule, write class) that the plan could hold and does not.
  const tuning = families.filter(f => f.split === 'tuning')
  const missing = []
  for (const [rule, spec] of Object.entries(RULES))
    for (const shape of spec.shapes)
      if (!tuning.some(f => f.rule === rule && f.shape === shape)) missing.push(`${rule}×${shape}`)
  console.log(
    `rule × shape pairs not covered in tuning: ${missing.length === 0 ? 'none' : missing.join(', ')}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, report: { type: 'boolean', default: false } },
  })
  const families = plan()
  if (values.out) writeFileSync(values.out, families.map(f => JSON.stringify(f)).join('\n') + '\n')
  if (values.report || !values.out) report(families)
}
