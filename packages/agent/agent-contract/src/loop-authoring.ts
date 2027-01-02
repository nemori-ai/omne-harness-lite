import {
  LOOP_DEFINITION_CATALOG,
  type LoopNodeCatalog,
  type LoopNodeEntry,
} from './loop-catalog.ts'

/** What each kind of node does and what its answer holds, said to an agent that writes a loop; one per kind of the catalog. */
export const LOOP_NODE_SUMMARIES = {
  take: 'Takes the inputs that wait for the run. answer.inputs lists each input with id, text and source, and with background, live or media when it came from them, and with said when its producer said it as data. Without wait, it takes what is there at once, even nothing. With wait true, it waits for a person. With wait a list of sources, it waits for an input from one of them. most limits how many it takes.',
  model:
    'Asks the model of the session with the conversation so far; asked again with nothing said since, it is told so first, so a loop may ask it about its own reply, with what to do in output. model asks another model this once; reasoningEffort, maxOutputTokens and output are those of chat. On reply, answer.value is the reply read by output when it fits, and answer.unfit says where when it does not. On reply, answer has text and actions, each action with id, name and arguments. On the other outcomes, answer has text.',
  act: 'Does the actions of one reply, given by their ids. answer.outcomes has one item for each action, with id, kind, ok, text and data.',
  compact: 'Compacts the conversation of the session.',
  extend:
    'Gives object to a point that this definition declares. answer.object is the object after the extensions at the point. answer.veto says why an extension stopped it.',
  tool: 'Calls the tool in name with arguments. answer has ok, text and data, where data is JSON or null. With detach true, the call runs in the background. answer.backgrounded names it, and its outcome comes back later as an input from session.background-outcome.',
  code: 'Runs program with the Code tool on input. answer has ok, text and data.',
  runtime_context:
    'Reads the named blocks of the runtime context. answer.values maps each block to its value. answer.missing lists the blocks that were not there.',
  media: 'Reads the media in ref as its original or as text. answer.data holds what it read.',
  chat: 'Asks the model in model one question: prompt, with system and media when given. It takes what chat of the tool Models takes, under the same names: reasoningEffort is how hard the model thinks, maxOutputTokens bounds the reply, and opening is what many calls share word for word. answer has text, and limit is true when the reply stopped at its output limit. With output, a JSON Schema, answer.value is the reply read by that schema. The schema is of a subset: the top is an object, and every object gives properties, lists each of them once in required and sets additionalProperties to false. An array gives items. Any other value gives one type (string, number, integer, boolean or null) and may give enum. Any schema may give description.',
  decide:
    'Asks the decisions model in model about state: instructions say what to judge, and the model chooses one of options. Without model, it takes the decisions model the person can choose now, the first by name when there are several. name sets the question key (choice by default). questions maps the names of further questions to questions as decide of the tool Models takes them, each with type (noul, choice or score), instructions and criteria: they are asked in the same call, and answer.answers maps each name to its answer, with noul, choice or score in it. The node leaves by the name of the chosen option, and answer.choice is that name.',
  generate:
    'Asks the generation model in model to make media from parameters. answer.products lists each product with kind and ref.',
  embed:
    'Asks the embedding model in model how near items are to each other; the fields are those of embed of the tool Models. answer.closest has the nearest pairs of items, each with items (their two places, from 0) and similarity. The node gives no vectors: a program that needs the numbers calls Models.embed itself in a code node.',
  rerank:
    'Asks the rerank model in model to put documents in the order of how well they match query; the fields are those of rerank of the tool Models. answer.ranking has one { document, score } for each, the best first, where document is its place in documents, from 0. A score tells the order in this one answer and nothing else: do not compare it with a fixed line.',
  live_open:
    'Opens a live call with the live model in model and gives it instructions. Without model, it takes the live model the person can choose now, the first by name when there are several. With conversation true, the call opens on the conversation of the session so far: the instructions of the Agent definition come before instructions, and the words said so far are the history of the call. Give history or conversation, not both. media is a handshake reference: with it, the voice goes straight between a device and the model. answer.call is the reference of the call. The call stays open in the background. Its events, and at last its end, come back as inputs from session.live-call. asks lists questions about what one side just said, each with name, about (caller or model), instructions and from, the line between 0 and 1: when the answer to the last part of a sentence of that side is at least from, an event of kind answer comes with the name and the probability.',
  live_say:
    'Says content into the open live call in call, as a directive, as context, or to speak. about names the delegation that it answers. answer tells if the call took it, saw it before (with its outcome), refused it (why) or was unavailable (why).',
  live_end:
    'Asks the open live call in call to end. Its end comes back as the last input of that call. When a loop reaches its end with a call still open, the run asks the call to end and waits.',
  live_relay:
    'Gives what came out of the open live call in call to the session that the call was opened for. heard is a list of the live values of inputs from session.live-call and session.live-trace, given one by one in order; with wake true, the words of the person among them wake that session. errand is work that the call hands over: {id, text, media, seq}, where id names it in this call, and text, media and seq may be null. heard goes before errand. What was given before is not taken twice. answer.refused says why that session takes nothing any more.',
  agent:
    'Gives instruction to an agent. mode delegate (the default) hands it to the Agent definition in agent; mode spawn starts a new agent, from agent when given. loop, model, effort, expectation and shape are passed on when given; model is the name of a chat model and effort is low, medium, high or xhigh. isolated true gives it a copy of the workspace to work in, and what it changed is taken into yours before its report: write it for agents that change files side by side. name says in a few words what it does; isolated true needs one, different for each item of a map. answer has ok, text and data, and withdrawn when the work was withdrawn. answer.data.report is the report as text. With shape, answer.data.value is the report read by it: with shape { properties: { pass: { type: boolean } }, … }, a when reads answer.data.value.pass. With detach true, it runs in the background like a detached tool. A live loop cannot dispatch to a live loop: the node leaves by blocked.',
  select_loop:
    'Selects the loop in loop for the next runs of this session, or clears the selection when loop is null: a call of Loops use or clear. The run under way keeps its loop. answer.data has outcome, loop and detail. unavailable: nothing changed. unknown: the change may have been sent; the node can run again, as the same selection changes nothing twice.',
  workflow:
    'Runs the published workflow definition in name on input. answer has ok, text and data, and withdrawn when it was interrupted. answer.data.report is the reply it ended with, as text. When the definition declares the shape of its outcome, answer.data.value is that reply read by it. With detach true, it runs in the background like a detached tool.',
  finish:
    'Ends the run, and says reply when given. The node leaves by vetoed when a veto stops the end.',
  fail: 'Ends the run as failed, because of reason. cause cannot-fit says that the loop does not fit the session.',
} as const satisfies Readonly<Record<keyof typeof LOOP_DEFINITION_CATALOG, string>>

function fieldsOf(entry: LoopNodeEntry): string {
  const said = Object.entries(entry.fields).map(
    ([name, rule]) =>
      `${name}${rule.form === 'literal' ? ' literal' : ''}${rule.required ? '' : '?'}`,
  )
  return said.length === 0 ? 'no fields' : said.join(', ')
}

function outcomesOf(entry: LoopNodeEntry): string {
  const own = [
    ...(entry.named === undefined ? [] : [`each key of ${entry.named}`]),
    ...entry.outcomes,
  ]
  const variants = entry.variants.map(
    variant =>
      ` With ${variant.field} ${'listed' in variant ? 'a list' : JSON.stringify(variant.equals)}: ${variant.outcomes.join(', ')}.`,
  )
  return `Outcomes: ${own.length === 0 ? 'none' : own.join(', ')}.${variants.join('')}`
}

/** One line for each kind of node of a catalog: its fields, what it does, its outcomes. */
export function loopNodeTable<C extends LoopNodeCatalog>(
  catalog: C,
  summaries: Readonly<Record<keyof C & string, string>>,
): readonly string[] {
  return Object.entries(catalog).map(([kind, entry]) => {
    const top = entry.where === 'top' ? ', top level only' : ''
    return `- ${kind} (${fieldsOf(entry)})${top}: ${summaries[kind as keyof C & string]} ${outcomesOf(entry)}`
  })
}

/** How to write a graph whose nodes come from a catalog: its shape, its routes, the kinds of node, choice and map. */
export function loopGraphGuide(catalog: LoopNodeCatalog): readonly string[] {
  return [
    'A graph is { start, vars?, nodes }. A node is { kind, its fields, exits }: exits gives every outcome of the node where to go. An exit is one route { to, when?, set?, back? } or a list of routes, each but the last with a when and the last without; the first whose when holds is taken. set writes variables of vars from expressions. The fields of a node read only the variables. The when and set of an exit also read answer, what the node was answered. Inside a map body, item and index are also read. A body has vars of its own. It reads the variables around it and sets only its own. Its return node gives one value to the map. Expressions are CEL, and json(value) gives any value as JSON text. A route that goes back to a node already passed must bound the cycle: back is "budget" (the calls an execution may make bound it) or { "max": n, "exhausted": node }.',
    'The kinds of node, their fields and their outcomes follow. ? marks an optional field. literal marks a field that takes a JSON value as written, not an expression.',
    ...loopNodeTable(catalog, LOOP_NODE_SUMMARIES),
    'choice makes no call and has evaluated. Its routes are tried in order. map (fields over, join "settle" or "first", limit?, body) runs body, a graph, once for each item of over, at most limit at a time. With join settle it has done, and answer.results has one { ok, value } or { ok, reason } for each item. With join first it has won (answer.value, answer.index) and none. return (field value) and raise (field reason) end one run of a body.',
  ]
}

const NODE_ROLES = {
  take: 'waiting inputs',
  model: 'session model',
  act: 'reply actions',
  compact: 'compact session',
  extend: 'loop point',
  tool: 'call tool',
  code: 'run Code',
  runtime_context: 'read blocks',
  media: 'read media',
  chat: 'one-shot chat',
  decide: 'choose option',
  generate: 'make media',
  embed: 'find items alike',
  rerank: 'order documents',
  live_open: 'a live call',
  live_say: 'a live call',
  live_end: 'a live call',
  live_relay: 'a live call',
  agent: 'call agent',
  select_loop: 'pick next loop',
  workflow: 'run workflow',
  finish: 'end run',
  fail: 'fail run',
} as const satisfies Readonly<Record<keyof typeof LOOP_DEFINITION_CATALOG, string>>

const RULES =
  'A graph is { start, vars?, nodes }. Node: { kind, fields, exits }; exits maps each outcome to { to, when?, set?, back? } or a list (all but last with when; first true runs). Node fields read vars; exit when/set also read answer. CEL expressions; json(v) encodes JSON. Cycles need back: "budget" or { "max": n, "exhausted": node }.'

const STRUCTURE = {
  choice: 'choice makes no call and has evaluated. Its routes are tried in order.',
  map: 'map (fields over, join "settle" or "first", limit?, body) runs body, a graph, once for each item of over, at most limit at a time. Inside a body, item and index are also read; a body has vars of its own, reads the variables around it and sets only its own. With join settle it has done, and answer.results has one { ok, value } or { ok, reason } for each item. With join first it has won (answer.value, answer.index) and none. return (field value) gives one value to the map and raise (field reason) fails one item; both end one run of the body.',
} as const

const briefOutcomes = (entry: LoopNodeEntry): string =>
  outcomesOf(entry)
    .replace(/^Outcomes: /u, '')
    .replace(/\.$/u, '')
    .replace(/\. With /gu, '; with ')

/** The kinds few loops need: the first look at the whole catalog has no room for a line of each, so it names them on one, and help on the kind says the rest. */
export const RARER_LOOP_NODES: ReadonlySet<string> = new Set<keyof typeof NODE_ROLES>([
  'runtime_context',
  'media',
  'generate',
  'embed',
  'rerank',
  'live_open',
  'live_say',
  'live_end',
  'live_relay',
  'workflow',
])

function rarerOf(kinds: readonly string[]): readonly string[] {
  if (kinds.length === 0) return []
  const roleOf = (kind: string | undefined) => NODE_ROLES[kind as keyof typeof NODE_ROLES]
  const said = kinds.map((kind, at) =>
    roleOf(kind) === roleOf(kinds[at + 1]) ? kind : `${kind} (${roleOf(kind)})`,
  )
  return [`Rarer kinds: ${said.join(', ')}.`]
}

/** One-pass map of a graph catalog: rules + one compact line per kind (fields, role, outcomes), those in `rarer` named together; per-kind semantics and answer fields live under category/<kind>. */
export function loopGraphBrief(
  catalog: LoopNodeCatalog,
  category: string,
  rarer: ReadonlySet<string> = new Set(),
): readonly string[] {
  const entries = Object.entries(catalog)
  const top = entries.filter(([, entry]) => entry.where === 'top').map(([kind]) => kind)
  const topNote = top.length === 0 ? '' : ` Top-level only: ${top.join(', ')}.`
  const lead = rarer.size === 0 ? 'The kinds of node, their fields and their outcomes follow. ' : ''
  return [
    RULES,
    `${lead}Each line is kind (fields) — role -> outcomes (? optional, literal raw JSON).${topNote} Details & answer shape: help with category ${category}/<kind>.`,
    ...entries
      .filter(([kind]) => !rarer.has(kind))
      .map(
        ([kind, entry]) =>
          `- ${kind} (${fieldsOf(entry)}) — ${NODE_ROLES[kind as keyof typeof NODE_ROLES]} -> ${briefOutcomes(entry)}`,
      ),
    '- choice (no fields) — routes in order -> evaluated',
    '- map (over, join literal, limit?, body) — per-item body -> done; join "first": won, none',
    '- return (value), raise (reason) — end map body',
    ...rarerOf(entries.flatMap(([kind]) => (rarer.has(kind) ? [kind] : []))),
  ]
}

/** Full semantics and answer shape per node kind, served on demand via help with category <category>/<kind>. */
export function loopGraphPlaces(catalog: LoopNodeCatalog): Readonly<Record<string, string>> {
  const table = loopNodeTable(catalog, LOOP_NODE_SUMMARIES)
  const kinds = Object.keys(catalog)
  return Object.freeze({
    ...Object.fromEntries(kinds.map((kind, at) => [kind, table[at] as string])),
    ...STRUCTURE,
    return: STRUCTURE.map,
    raise: STRUCTURE.map,
  })
}
