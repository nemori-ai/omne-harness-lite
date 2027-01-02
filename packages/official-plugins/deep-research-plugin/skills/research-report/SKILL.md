---
name: research-report
description: When the result is a report, a brief, or a page to pass on, or when an earlier one is questioned, extended, or brought up to date. Covers its structure, its sources, and the page that is built from it.
---

# The report

- It is there from your first look and changes until you hand it over; it is never written up at the end.
- It opens with the conclusion, in a few sentences that answer the question and name the main figures. Then the body. Then the open questions, a few lines, when something is disputed, not found, or not confirmed. Then the sources, one list: title, who published it, date, link.
- Change one section at a time, where the finding belongs: writing the whole anew drops findings. Headings are those of the request or the user's form, else the ones by which this reader would look for the answer.
- **Set its length before the first whole draft, in minutes of this reader.** Someone who has to decide gives it ten; someone who asked for a survey or a full review gives it an hour; what the user said about length or coverage goes before both. Ten minutes are 2,000 words, or 3,000 characters of Chinese. A list or table that was asked for in full is not cut to fit. Count after each whole draft. What does not fit is what would change least in what this reader does: it goes, or, if it proves what stands there, into a second file beside the report, `<name>-evidence.md`, which the report links. Once the length is reached, a finding comes in and something weaker goes out. A text within its length stays one file.
- Give the background that this reader lacks, no more, then what your sources add: the figure, the date, the name, the case. Explain why it is so and what follows.
- Put the source right after the fact, in the user's way of citing, else as a link with a short name: `([BWP, 2024](https://…))`; for code the file and line, for documents the file and page. No codes such as `[C1]`. What everybody in the field knows needs no source.
- A figure is a picture, `![what it shows](figures/01-sales.svg)`, also when there is no page: never bars or boxes made of characters. How to draw one: `research-design`.
- Leave out a row, a column, or a table that would only say that nothing was found, unless the request asks for exactly that.
- Doubt gets a few words, once, at the fact it concerns. Scope and method take a few sentences where they are needed.
- The report speaks to its reader. How it was made belongs in your reply.

## The page

A designed page costs more than a file, so the user switches it. `deep-research.web-page` in your runtime context says what holds in this conversation: `wanted: true`, a report whose form the user left open also becomes a page; `wanted: false`, or nothing there, the Markdown file is the whole result. What the user says in a message goes before that: asked for a page, make one; asked for a file by its name or kind, hand over that file and no page. An answer of a few sentences, a table, and a file in a fixed format never need one.

First the check comes back and the report is corrected; only then the page. A report that still changes makes the page twice. Then hand it to the agent `research-designer`: the path, who reads it, and any brand, template, or taste of the user. Then open the page it brings, and compare what its first screen says with your report. An update of the report goes back to it with the design folder that is there.

The page works without a network. The text stays in the Markdown file; the look comes from a design folder:

`node <directory of this skill>/scripts/report.mjs <report.md> <report.html> [<design folder>]`

Without a design folder it makes a plain page: enough when the agent is not here or the user only wants something to open. The directory is the one that `Skills read` gives for this skill. Hand the page over with `Files preview`, so that it opens beside the conversation, and link the Markdown file. No archives and no list of parts.

## Going on

The folder keeps the notes, the parts, and the design. For a question, a section to extend, or an update, start from them. Research only what is new, change the result in place, and say which conclusions changed.
