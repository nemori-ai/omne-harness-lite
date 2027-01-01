---
name: work
description: 把手上的事写成一份交代，派给办公 agent 另起一段去做，做完报回来。
argument-hint: <要办的事>
---

Hand this piece of work to the agent `work`, which does it in a session of its own and reports back: $ARGUMENTS

First write the brief, so that it can start without asking again. It sees nothing of this conversation:

- what is wanted, who receives it, what they will do with it, and by when;
- what was said and decided here that bears on it, in the user's own words where they matter;
- the files and places it needs, by full path, and the rules or models that were named;
- the limits, and what is still open. Mark a guess as a guess. Nobody is there to ask: say that it settles what it can, and puts the rest in its report.

Then dispatch it with `Agents` in the mode `delegate`. Do not do the work here as well. When the report comes, tell the user the result, where it is, and what still needs them.
