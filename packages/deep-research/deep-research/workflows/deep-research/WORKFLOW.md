---
name: deep-research
summary: Researches a broad question or fills a long table. It plans, researches the parts at the same time, has each part checked at its sources by another agent, and puts them together into one result file.
input:
  type: object
  properties:
    request: { type: string, description: 'The words of the user in full, with every limit they set.' }
    context: { type: string, description: 'What was settled with the user, or an empty string.' }
    folder: { type: string, description: 'A new folder for the brief, the parts and the checks.' }
    result: { type: string, description: 'The path of the result file.' }
  required: [request, context, folder, result]
  additionalProperties: false
outcome:
  type: object
  properties:
    result: { type: string, description: 'The path of the result file.' }
    open: { type: array, items: { type: string }, description: 'What is not confirmed, not found, or disputed.' }
    missing: { type: array, items: { type: string }, description: 'What the request asks for and the result does not have.' }
    next: { type: string, description: 'What the one who started the workflow still does before handing over.' }
  required: [result, open, missing, next]
  additionalProperties: false
---

The method is in the skill `deep-research`. The steps:

1. **lists** has three agents, each from another angle and without seeing the others, list what belongs in the result. What one agent does not think of, nobody would look for later.
2. **plan** puts the lists together, writes the brief, and divides the work into parts.
3. **parts** runs once for each part, six at a time: one agent researches and writes the part, another one opens its sources and corrects it. A part that fails does not stop the others.
4. **whole** joins the parts, does what a failed part left open, and adds what only the whole can show.

The brief and the parts stay in the folder, so that later questions can start from them.
