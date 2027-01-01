# A sheet to fill in or to count with

Three people use it: one fills it in and fears a mistake, one changes an assumption, one finds it half a year later. They want to fill it in right, change it right, and know whether to believe it.

It is one of three. A **list** has one row for each thing, so that one can filter and add up. A **model** has a few assumptions and what follows from them. A **form** is printed and signed. What suits a form can spoil the other two.

## Check the finished file: answer each by pointing to a cell

| Ask | It guards against |
| --- | --- |
| What do they open it for: who still has it, what it comes to? Is that on the first screen, without a filter or another sheet? | An answer one has to dig for |
| Does somebody who opens it the first time see which cells are theirs, and how to go on? | Formulas typed over |
| To change one assumption, is one cell enough? Which formula has a number in it? | Half a change |
| Type something impossible: a minus, a wrong date, one digit more. Which cell lets it pass? | Mistakes found a month later |
| Is the formula the same all along a row or column? Where not, does it say why? | The one cell that counts otherwise |
| Do the parts add up to the whole, and does the first sheet show whether they do? | Totals that are off and nobody sees it |
| Which column has no unit? | 31 yuan or 31万 |
| What is hidden, and what does only a colour say? | What the next person never finds |
| Put in a hundred rows more: do sums, filters and charts take them along? | Rows that are not counted |

Put units into the heading or a column of their own, never beside the number. An empty cell is either still to be filled in, and looks it, or has nothing, and says why.

## Seen too often

- A merged title over the table, so that the heading is no longer the first row of a list
- Totals typed as numbers
- Every cell with a border, every second row with a colour, the total in red on yellow
- One sheet that is list, model and report at once
- A cover, a chart or coloured bars nobody asked for

## Samples

| File | Look at |
| --- | --- |
| `sheet-good.xlsx` | A model: yellow cells are to fill in, the answer stands at the top, a limit that is passed turns red |
| `sheet-good-2.xlsx` | A list: one row for each thing, choices to pick from; the first sheet adds it up by itself |
| `sheet-bad.xlsx` | The first one as a form with typed totals |
