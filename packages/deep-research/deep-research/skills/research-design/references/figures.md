# Figures

A figure is there because it shows something that words cannot show as fast. If you can take it out and nothing is lost, leave it out.

## Choose the form

| What the reader should see | Form |
| --- | --- |
| Exact values to look up | A table, never a picture |
| How sizes compare | Bars from zero, sorted; or things drawn to scale |
| How something changed over time | A line, with its events written on it |
| Two measures of the same items | Points, each with its name |
| When things happened, and what overlapped | A timeline with a true scale |
| Where | A plain map, with only the places that count |
| How a thing works | A drawing of the thing itself, cut open or taken apart, labels beside it |
| Who hands what to whom | Arrows between five to nine places |
| What it looks like, feels like, was like | An illustration, or a picture that may be used |

One figure makes one point. Two scales in one chart make a false link: use two small charts on one time axis.

## Draw

- The values come from the report, or are calculated from it. Keep them in a file beside the figure and compute positions from it with a program. A gap stays a gap; an estimate looks different from a measured value.
- The title says the point: "Sales fell by half after the subsidy changed", not "Sales by year". Units stand at the values.
- Write names at the lines and bars instead of a legend. Gray for what supports, the accent for what matters.
- Take type, line weight, and color from the page, so that figure and text are one thing. The drawn lines may carry the idea: a surveyor's line, a woodcut's, a circuit's.
- SVG does not wrap text. Break labels yourself, leave room for Chinese, and keep labels readable at phone width: a second, narrower drawing often beats one that shrinks.
- `<title>` and `<desc>` inside the SVG, for readers who cannot see it.

## Pictures

- For things that exist, a real picture that may be used is best: note its owner, licence, and address. It goes into the page as a file.
- Generate an illustration when the subject has a body that no chart shows, and an image model is available: a cutaway, a scene, a material. Give the model the facts it must keep and the look of the page. Ask for no text in the image; set labels over it in the page.
- An illustration is marked as one. It never stands in for evidence.

## Check

Open each figure at the size it has in the page: text cut off, labels on labels, arrows that end in the wrong place, colors that say something else than the words. Compare each value with the report.
