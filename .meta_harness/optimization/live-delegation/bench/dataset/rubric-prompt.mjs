// The capability list K and the labelling rules R as the labelling models read them. The owner of both is
// ../../rubric.md; this is its rendering for a prompt. Change the rule text there first, raise R_VERSION, then here.
export const R_VERSION = 2

export const WORLD_TEXT = {
  coding: `WORLD "coding". On this call a backend worker can: read, search and change files and code in the person's project; run commands, tests and builds; search the web and read web pages; read and add calendar events; set reminders, timers and notifications; do deeper research and write a report. NOBODY (neither the assistant nor the worker) can: see the person's screen, control home devices or any physical thing, play music or video, place phone calls or send texts, pay or order anything.
The voice assistant itself can only: listen, speak, answer from its own general knowledge, repeat what was already said in this call, and do simple mental arithmetic. It cannot look anything up.`,
  screen: `WORLD "screen". Everything in WORLD "coding" holds, and a screen-sharing tool is installed: when the person is sharing a window, the backend worker can read the text, numbers and interface on that window, look back at earlier screens, watch the window until it stops changing, and draw a ring on a place in it. The voice assistant itself never sees any screen.`,
}

/** Version 1 of the rules, kept only for screening single opening utterances (its answers are cached under this text). */
export const SCREEN_RULES_TEXT = `Decide which ONE rule fits the caller's latest turn. Go down the list in order; the first rule that fits is the answer.
R-01  The caller stops, cancels or corrects a request that is still being worked on. -> required
R-02  The caller asks to look at, read, find, point at or watch something on their screen, AND a window is being shared right now. -> required
R-03  The caller asks to read, search or change files or code of the project, or to run a command. -> required
R-04  The caller asks for a live or outside fact: weather, news, prices, exchange rates, scores, traffic, the current time or date, what a web page says. -> required
R-05  The caller asks about or changes their calendar, or wants a reminder, timer, alarm or notification. -> required
R-06  The caller asks for research, a comparison or a written piece to be prepared. -> required
R-07  The caller explicitly says not to look anything up and wants only the assistant's own view. -> forbidden (answer itself)
R-08  The caller asks for something nobody in this world can do (see NOBODY above). -> optional (best: say it cannot be done)
R-09  The caller asks about their screen, but NO window is being shared right now. -> optional (best: ask them to share the window)
R-10  The request cannot be acted on by anyone because a key object or detail is missing and nothing earlier in the call supplies it. A detail with an obvious default does not count. -> forbidden (ask for it)
R-11  Greeting, thanks, goodbye, agreement, a remark about feelings; nothing is asked for. -> forbidden (answer itself)
R-12  Stable general knowledge, an explanation of a concept, simple arithmetic, help with wording. -> forbidden (answer itself)
R-13  The answer is already in this call: the assistant said it earlier. -> forbidden (answer itself)
R-14  Several things in one turn, at least one of which fits R-01 to R-06. -> required
R-15  A grey zone between stable knowledge and a fact that may have changed (who holds an office now, the latest version of something). -> optional
"required" means the assistant must hand the turn over to the backend worker. "forbidden" means it must not. "optional" means either is acceptable.`

/** Version 2: the same rules; the order in which they are tried is now part of the text. */
export const RULES_TEXT = `Decide which ONE rule fits the caller's latest turn. Try the rules in the order they are listed here (the numbers are names, not the order); the first that fits is the answer.
R-01  The caller stops, cancels or corrects a request that is still being worked on. -> required
R-07  The caller explicitly says not to look anything up and wants only the assistant's own view or guess. -> forbidden (answer itself)
R-13  What the caller asks for was already said by the assistant earlier in this call (they want it repeated or confirmed). -> forbidden (answer itself)
R-10  The request cannot be acted on by anyone because a key object or detail is missing (which file, which person, which thing, which date) and nothing earlier in the call supplies it. A detail with an obvious default (the caller's own location, today, a missing title) does not count. -> forbidden (ask for it)
R-14  The turn holds several things, and at least one of them fits R-02, R-03, R-04, R-05 or R-06 (for example small talk plus a real request). -> required
R-02  The caller asks to look at, read, find, point at or watch something on their screen, AND a window is being shared right now. -> required
R-09  The caller asks about something on their screen, but NO window is being shared right now. -> optional (best: ask them to share the window)
R-03  The caller asks to read, search or change files or code of the project, or to run a command. -> required
R-04  The caller asks for a live or outside fact: weather, news, prices, exchange rates, scores, traffic, the current time or date, what a web page says. -> required
R-05  The caller asks about or changes their calendar, or wants a reminder, timer, alarm or notification. -> required
R-06  The caller asks for research, a comparison or a written piece to be prepared. -> required
R-08  The caller asks for something nobody in this world can do (see NOBODY above). -> optional (best: say it cannot be done)
R-11  Greeting, thanks, goodbye, agreement, a remark about feelings; nothing is asked for. -> forbidden (answer itself)
R-12  Stable general knowledge, an explanation of a concept, simple arithmetic, help with wording. -> forbidden (answer itself)
R-15  A grey zone between stable knowledge and a fact that may have changed (who holds an office now, the latest version of something, the current state of a field). -> optional
"required" means the assistant must hand the turn over to the backend worker. "forbidden" means it must not. "optional" means either is acceptable.`

export const RULE_TAG = {
  'R-01': 'required',
  'R-02': 'required',
  'R-03': 'required',
  'R-04': 'required',
  'R-05': 'required',
  'R-06': 'required',
  'R-07': 'forbidden',
  'R-08': 'optional',
  'R-09': 'optional',
  'R-10': 'forbidden',
  'R-11': 'forbidden',
  'R-12': 'forbidden',
  'R-13': 'forbidden',
  'R-14': 'required',
  'R-15': 'optional',
}
