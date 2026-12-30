# Interaction

A page that only sits there is complete. Interaction has to earn its place by one of three things:

1. **Check**: point at a value and see the exact number and its source.
2. **Compare**: the reader picks the year, the country, the option, or the assumption, and sees what changes.
3. **Go deeper**: open a detail, a step, or a layer of a drawing without losing the place.

- Everything that matters is visible before anyone touches anything, and in print. The first state is the most telling one, not an empty one.
- A control says what it does and stands at what it changes. Use real buttons, inputs, and tables, so that the keyboard works; show the focus. What a pointer finds by hovering, a finger finds by tapping.
- Move things only when the movement carries meaning, such as one state becoming another, for a third of a second at most, and not at all under `prefers-reduced-motion`.
- A table with more than a dozen rows gains from sorting; one with several kinds of rows from a filter. Keep the order that the report argues with as the first one.
- A calculator shows its formula and its assumptions, and starts from the values of the report.

Write plain JavaScript in `design/script.js`, or inside the figure's `.html` file. Give the parts of a figure ids and classes of their own, since all figures share one page. The page has no network: put the data into the file.
