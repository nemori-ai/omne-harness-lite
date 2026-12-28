---
name: research-visuals
description: How to add figures to a research report, a brief, or an analysis. It covers which facts gain from a picture, which form fits, how to draw it as SVG from checked numbers, and how to check it. Use it when a report has figures to show as a chart, a timeline, a process, a structure, or a map of relations. Not for a request that wants text or a table only.
---

# Figures for research

A figure is there because it shows something that the words cannot show as fast: a shape over time, a gap between sizes, an order of events, how parts connect. If you can take it out and nothing is lost, leave it out. Most reports need none to four.

## Choose the form

| What the reader should see | Form |
| --- | --- |
| Exact values to look up, several attributes for each item | A Markdown table, never a picture |
| How sizes compare | Horizontal bars, sorted, from zero |
| How something changed over time | A line, or bars for a few periods |
| Two measures of the same items against each other | Points, each with its name |
| When things happened | A timeline with a true scale |
| How a thing works, who hands what to whom | Boxes and arrows, five to nine boxes |
| What something consists of | A drawing of the parts with their names beside them |

One figure makes one point. Two scales on one chart make a false link: draw two small charts that share the time axis.

## Take the data

Use only values that the report states with a source, or that you calculated from them. Keep the values in a small file beside the figure, and compute positions and lengths from it with a program. Do not place marks by eye. A gap in the data stays a gap; an estimate looks different from a measured value and says so.

## Draw

Write each figure as an SVG file, `figures/01-<name>.svg`, with a `viewBox` and the same size in `width` and `height`, about 960 wide, and nothing loaded from outside.

- The title is the point in one sentence: "Sales doubled after 2021", not "Sales by year".
- White ground, dark text, gray for what supports, one accent color for what matters. Add colors only when the reader must tell several series apart, and then name each series at its line or bar instead of in a legend.
- Text at 14 or larger, in `font-family="system-ui, sans-serif"`, in the language of the report. Units are on the axis or on the values. SVG does not wrap text: break long labels into lines yourself, and leave more room than you think for names in Chinese.
- Leave out frames, shadows, gradients, and grid lines that nobody reads.
- Add `<title>` and `<desc>` inside the SVG for a reader who cannot see it.

## Check

Turn the SVG into a picture and look at it, with any program that is here: a browser without a window, `rsvg-convert`, or a library in Python or Node. Look for text that is cut off, covers other text, or leaves the picture, and for arrows that end in the wrong place. Then compare each value with the report. If you cannot make a picture here, compute the extents of the labels from their length and font size, and say that nobody has looked at the figure.

## Put it in

`![The point of the figure](figures/01-name.svg)` stands next to the text that it serves, with a line under it in italics that names the source and, where it applies, how a value was calculated. The text says what to see in it. A figure does not repeat a table beside it.
