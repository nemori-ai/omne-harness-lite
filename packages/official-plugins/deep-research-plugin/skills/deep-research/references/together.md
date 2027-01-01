# With other agents

Other agents give you more reading than fits into one head, and eyes that did not write the text. Each one costs about what you cost, and knows only what you tell it. Use them when the question is wide, not because it is important: a question with a handful of sources is done sooner alone. Three to five at a time are plenty; do not give the same part to two.

## Who

The agent `research-reader` does one part by itself and cannot hand it on. Take another agent only when the user has one for the field. Never give a part to `deep-research` or to an agent that has the tool `Agents` without the sentence "Do this yourself. Do not hand any of it to other agents.": they start the inquiry again, one below the other, at many times the cost.

Leave `model` out for `research-reader`: its default is cheap and reads well, whatever you run on. Name another only when the user asked for one, or when a part turned out to need a stronger head. A strong model on one helper can cost more than the rest of the inquiry together.

## What to hand out

- **Side by side**: parts that do not wait for each other, such as the sections of a survey, batches of rows, the options of a choice, rival explanations.
- **The whole question again, blind**, when a gap would cost the reader much: `research-coverage` says how.
- **For fresh eyes**: checking the facts that the result rests on, or arguing against your conclusion.
- **For the reading**: a long search of which you need only the outcome.

Keep for yourself what depends on everything: the plan, contradictions between parts, the conclusion.

One call looks like this: `Agents dispatch {"mode": "delegate", "agent": "research-reader", "name": "heat pumps in Japan", "isolated": false, "instruction": "…"}`. While other work of yours is open, a call that has a `name` is refused without `isolated`; `false` lets them all write into this workspace, each into a file of its own.

Give each agent the request of the user in its own words with every limit, the one question it has to answer, what belongs to others, where good sources are, and the form in which to hand back. Let it write finished text or rows into a file while its sources are at hand, and answer with the path and what is open. Join such files with a program and then edit: writing them out again loses facts.

## Which way

- **A few parts, or you want to steer in between**: hand them out one by one, look at what comes back, and decide the next ones. This is the usual way.
- **Many alike steps in an order that is known beforehand**: write a workflow for this question. It keeps the order, runs steps at the same time, goes on when one fails, and lets you give the simple steps to a cheaper model. You give up the freedom to change course, so do not use it where one finding decides the next step.

An agent or a workflow of the user that fits the part comes first. Say in the brief which skills of theirs hold for it, because the other agent does not know what you know.

What runs in the background needs no watching: say what is under way and end your turn. When it comes back, the work is yours again: put what holds into the result first, then fix what falls short, and research what is still thin.

## A workflow of your own

Batches of alike items, one agent for each, then a check for each, joined by a program: that is the shape it serves best. Rounds serve when each round is the same step on what the last one left open.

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
      "agent": "\"research-reader\"",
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
            "agent": "\"research-reader\"",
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
