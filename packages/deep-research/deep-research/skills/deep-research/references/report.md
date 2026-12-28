# A report

A report is a Markdown file. It opens with the conclusion in a few sentences that answer the question and name the main figures, then the body, then the open questions when something is disputed, not found, or not confirmed, then the sources, one list for the whole report, with for each source its title, who published it, its date, and its link. Scope, definitions, and method take a few sentences where they are needed, not a section of their own, unless the user asked for them. All headings are in the language of the report. A reader should get through it: tell what matters in prose, put long rows of values into one table, and say nothing twice.

When a figure would show something faster than words, add it with the skill `research-visuals`.

Unless the user asked for another form, also build one page that can be read and sent on without a network:

`node <directory>/scripts/report.mjs <report.md> <report.html>`

`<directory>` is the one that `Skills read` gives for the skill `deep-research`. When you do not have it any more, read the skill again: do not search the disk for the script, and do not write one of your own.

It puts the pictures into the page, adds a table of contents, and prints links it could not make sense of. Hand over the page and the Markdown file. Without Node, hand over the Markdown file.

Reply in a few lines: the conclusion, where the result is, and what the reader should know, such as what could not be confirmed.

## Going on from an earlier report

The folder keeps the brief, the notes, and the parts. For a question about the report, a section to extend, or an update, start from them. Research only what is new, change the result in place, and say which conclusions changed.
