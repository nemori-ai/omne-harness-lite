---
name: office-files
description: Make or change Word, Excel and PowerPoint files that are right, whole and worth handing over. Read it before you make one, and before you change one that somebody gave you; it says what breaks without a word, what to settle first, and what good looks like for each occasion. In Chinese - 做或改 Word、Excel、PPT，报告、方案、汇报、预算表、台账、合同、公文、幻灯片.
---

# Word, Excel and PowerPoint files

## Settle before you begin

Answer these three from what you have. Ask the user only what the material does not say.

| Ask | What hangs on it |
| --- | --- |
| Will somebody stand there and speak? | With a speaker there are few words, and the detail goes into the notes. Without one, every page explains itself |
| Will a program go on counting with it? | Then one fact stands in one cell, nothing is merged or hidden, and a number is typed in one place only. A sheet that is printed and signed may be merged |
| Is there a form that has to be kept? | An official document or a contract follows its rules, and an organization with a template gets its template |

Then write a list of what the material holds that the reader acts on: each date, amount, limit, duty and name, with its condition and who said it. "Fang thinks the weather did it" is not "the weather did it". Few words on a page is a matter of wording; it is never a reason to lose one of these. What does not fit goes into the notes, a table or a second file.

What the user says now takes priority over the organization's template, and the template over this page. In somebody else's file you follow the looks it has; do not redesign it. What you add has the same parts in the same places as its neighbours.

## Open the page of the occasion

Only when you make something new or rework much of it. For one figure or one sentence, skip this.

| What it is | Page |
| --- | --- |
| Slides somebody speaks to | [references/spoken-slides.md](references/spoken-slides.md) |
| Slides that are sent and read | [references/read-slides.md](references/read-slides.md) |
| How the business or the work is doing | [references/business-report.md](references/business-report.md) |
| A sheet to fill in or to count with | [references/working-sheet.md](references/working-sheet.md) |
| A plan or a proposal that wants a yes | [references/proposal.md](references/proposal.md) |
| Rules, a contract, an official document | [references/binding-text.md](references/binding-text.md) |

Each has files in `samples/`, good ones and a bad one. Look at them with `Office render` (find `Office` with `Tools`) when you cannot picture the result. They show what good can be; they are not templates.

## Change only what you were asked to

The file you were given stays as it is. Your result is another file, and the original is its base when you publish.

To put other content into some cells, or another wording into a text, use the script. It writes the new file, and every other part keeps its bytes.

    node <directory of this skill>/scripts/office.mjs edit <base> <new file> <changes.json>

`changes.json` is a list. For Excel, each change names one cell, where `Files open` shows a row such as `预算!A7:F7`:

    [{ "at": "预算!B7", "value": 310000 }, { "at": "预算!E7", "formula": "B7*C7" }]

For Word and PowerPoint it names the place and the words in it:

    [{ "at": "付款方式 › 第 2 段", "from": "30 日", "to": "45 日" }]

Leave out of `from` what only reading adds: the number of an automatic list, `[脚注 1]`, `[+…+]`. Either every change is made or none is; if none, the script says why. To change more later, start from your last result and write another file. For rows, columns, paragraphs, slides and pictures write your own code.

What breaks without a word:

- **A library that saves a whole workbook.** `openpyxl` draws charts anew and drops shapes, form controls and data connections. Where there is more in the file than cells, use the script, or change the XML of the one part.
- **Rows or columns put in.** The library moves the cells. Formulas, chart ranges and names go on pointing at the old place.
- **A formula you wrote has no value yet.** A program that does not calculate, such as a preview on a phone, can show it empty. `Office recalc` writes the values in.
- **A number with its unit in the cell.** `31万` and `１２` are texts: a sum passes over them.
- **Speaker notes that `python-pptx` writes.** It does not list their master, and Keynote then does not open the file at all. `office.mjs check` says which line to put in.
- **A function or a font of one program only.** Older programs cannot calculate `XLOOKUP`, `LET` or `FILTER`, and a font that is missing gives every line another width.

Ask the user first in two cases: the file is signed, and any change makes the signature void; or it has macros and rows or columns would move, because a macro can hold row numbers. Never write into a macro.

## Finish

1. In a workbook whose formulas or numbers changed, `Office recalc` with `base`.
2. `Office render`, and look. It says what it measured and what it found in the file; the picture shows the rest. Put right what is wrong and look once more. Two rounds are enough; when a round made it worse, go back to the version before. Nothing wrong: stop.
3. Hold the file against your list. This names each of the words that stands nowhere in it:

       node <directory of this skill>/scripts/office.mjs check <file> "3月5日" "1,200元" "两人签字"

   Put in what is missing. What you leave out on purpose, say in your reply.
4. `Files publish` with `base`, the original, and `meant`, the places you were to change; `全部内容` stands for all cells and words, as when you fill in a template. What else changed comes back as a list: put it back, or name it if it was meant too. A formula or chart that still points at the old place has to be corrected, and a macro put back: naming those does not help. For a file made from nothing, `base` is `none`.
5. In your reply say what you did not read, count or look at, and what the user should know: a total now over its limit, a figure that was wrong before you came.

Charts, tables and slides stay things one can click and change. Never hand over a page as one picture.

Files made this way have been opened in the layout program behind the `Office` tool and in Pages, Numbers and Keynote, not yet in Microsoft Office, WPS, or the programs of Google, Tencent and Feishu. Say so when it matters to the user which one they use. What `office.mjs check` tells of Pages, Numbers and Keynote counts when the file goes to somebody with a Mac, or you do not know to whom; in Pages the lines stand wider apart, so leave room at the foot of what has to be one page.

When the user is there, wants slides and has not said what they should look like, show two or three first pages that differ much, and let them pick. When nobody is there, choose, and say what you chose.
