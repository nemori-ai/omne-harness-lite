# With other agents

Other agents give you more reading than fits into one head, and eyes that did not write the text. They cost several times as much, and each one knows only what you tell it. Use them when the question is wide, not because it is important.

## What to hand out

- **Side by side**: parts that do not wait for each other, such as the sections of a survey, batches of rows, the options of a choice, rival explanations.
- **For fresh eyes**: checking the facts that the result rests on, or arguing against your conclusion.
- **For the reading**: a long search of which you need only the outcome.

Keep for yourself what depends on everything: the plan, contradictions between parts, the conclusion.

Give each agent the request of the user in its own words with every limit, the one question it has to answer, what belongs to others, where good sources are, and the form in which to hand back. Let it write finished text or rows into a file while its sources are at hand, and answer with the path and what is open. Join such files with a program and then edit: writing them out again loses facts.

## Which way

- **A few parts, or you want to steer in between**: hand them out one by one, look at what comes back, and decide the next ones.
- **Many alike steps, or a fixed order with checks**: write a workflow for this question. It keeps the order, runs steps at the same time, and goes on when one fails, while the conversation stays free.
- **A broad report or a very long table with nothing special about it**: the ready workflow `deep-research` plans, researches the parts, has each checked by another agent, and joins them. Run it with `{"name": "deep-research", "input": "<the JSON below, as text>"}`:

  `{"request": "<the user's words in full>", "context": "<what you settled with them, or an empty string>", "folder": "<a new folder for the work, such as research/heat-pumps>", "result": "<the path of the result file>"}`

What runs in the background needs no watching: say what is under way and end your turn. When it comes back, the work is yours again: read the result whole, fix what falls short, and research what is still thin. If the user changes direction while it runs, stop it, keep what still holds, and go on with the new words.

## A workflow of your own

Shape it after the question. Patterns that serve research:

- **Rounds**: look, follow all leads at the same time, look again at what is still open, until a round brings nothing new. For questions where one finding opens the next.
- **Rivals**: one agent for each explanation or option, each looking for what speaks against its own, then one that weighs them.
- **Batches**: one agent for each batch of rows, one check for each batch, then joining by program.
- **Trail**: one agent for each claim, each going back to the origin, then the verdicts side by side.

This one works in rounds. Change the instructions and the shape to fit:

```json
{
  "start": "take",
  "vars": { "ask": "", "leads": [], "found": [], "why": "" },
  "nodes": {
    "take": {
      "kind": "take",
      "exits": { "taken": { "to": "look", "set": { "ask": "answer.inputs.map(m, m.text).join('')" } } }
    },
    "look": {
      "kind": "agent",
      "agent": "\"deep-research\"",
      "instruction": "\"The question:\\n\" + ask + \"\\n\\nFound so far:\\n\" + json(found) + \"\\n\\nYour step: say which leads are worth following next, at most six, those first that could change the answer. Give none when the question is answered. Do not follow them yourself.\"",
      "shape": {
        "type": "object",
        "properties": { "leads": { "type": "array", "items": { "type": "string" } } },
        "required": ["leads"],
        "additionalProperties": false
      },
      "exits": {
        "report": [
          { "when": "size(answer.data.value.leads) > 0", "to": "follow", "set": { "leads": "answer.data.value.leads" } },
          { "to": "finish" }
        ],
        "failed": { "to": "lost", "set": { "why": "answer.text" } },
        "withdrawn": { "to": "lost", "set": { "why": "\"withdrawn\"" } },
        "blocked": { "to": "lost", "set": { "why": "answer.text" } }
      }
    },
    "follow": {
      "kind": "map",
      "over": "leads",
      "join": "settle",
      "limit": 6,
      "body": {
        "start": "dig",
        "vars": { "got": "", "why": "" },
        "nodes": {
          "dig": {
            "kind": "agent",
            "agent": "\"deep-research\"",
            "instruction": "\"The question:\\n\" + ask + \"\\n\\nYour step is this lead only:\\n\" + item + \"\\n\\nAnswer with what you found, each fact with its source, and what it means for the question.\"",
            "exits": {
              "report": { "to": "back", "set": { "got": "answer.text" } },
              "failed": { "to": "gone", "set": { "why": "answer.text" } },
              "withdrawn": { "to": "gone", "set": { "why": "\"withdrawn\"" } },
              "blocked": { "to": "gone", "set": { "why": "answer.text" } }
            }
          },
          "back": { "kind": "return", "value": "{'lead': item, 'found': got}" },
          "gone": { "kind": "raise", "reason": "why" }
        }
      },
      "exits": {
        "done": {
          "to": "look",
          "set": { "found": "found + answer.results" },
          "back": { "max": 3, "exhausted": "finish" }
        }
      }
    },
    "finish": { "kind": "finish", "reply": "json(found)", "exits": { "vetoed": { "to": "finish", "back": "budget" } } },
    "lost": { "kind": "fail", "reason": "why" }
  }
}
```
