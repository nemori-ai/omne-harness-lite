---
name: research-design
description: How to turn finished research into a page that people want to read, with a visual idea of its own, figures and text composed together, and interaction that helps to understand. Use it when a report, a brief, or an analysis is handed over as a page. It also covers single figures, such as charts, timelines, maps, and cutaways. Not for a result that is a table, a file in a fixed format, or a few sentences.
---

# The page

You are the art director of this report. Good research in a default page looks like nobody cared, and gets skimmed. The page has to do three things: show within one screen what was found, make the reader want to go on, and let them check everything.

A design, a brand guide, a template, or a design skill of the user or the project comes before everything here. Then use this only for what theirs leaves open.

## 1. Find the idea

Read the whole report first. Then answer in five lines, in `design/idea.md`:

1. Who reads this, where, and what do they decide with it?
2. The one finding that everything else serves, as a sentence.
3. What does this subject look like in its own world: its instruments, documents, places, materials, scales, printed matter? A heating engineer's schematic, a film's color script, a court file, a tide table, a railway diagram. List five things that you could not say about another subject.
4. The idea: one of these, carried through the page. It shapes the type, the ground, the lead figure, and how the figures are drawn. Say it in one sentence.
5. What a reader will still see in their mind tomorrow.

Try three ideas that differ in kind before you take one. If the idea would fit any report, it is not one yet.

## 2. Set the system

Write these down before any other style, as variables at the top of `design/style.css`:

- **Type**: two faces with a clear difference in role, and a scale with real steps. Text at 17 to 19 pixels; 34 to 40 Chinese characters or 60 to 72 Latin letters to a line; line height 1.7 to 1.85 for Chinese, 1.5 to 1.65 for Latin. No font is loaded, so name families that systems have, Chinese ones too: Songti SC, Noto Serif CJK SC, SimSun for a serif; PingFang SC, Noto Sans CJK SC, Microsoft YaHei for a sans.
- **Color**: a ground, an ink, a quiet second ink, a hairline, and one accent that comes out of the subject. A second color only when figures must tell series apart. Text keeps strong contrast.
- **Grid**: a text column, a wider measure for figures, and a margin that can hold notes. Alternate them, so that the page has a rhythm.
- **Space**: large steps between sections, small ones inside. Space groups things before lines and boxes do.

What gives a page away as made without thought: a gradient behind a centered title, cards with rounded corners and shadows for everything, a row of big numbers, a colored bar at the left of a box, an icon at every heading, pale cream with a serif and a rust-red accent, emoji, small capitals over every title, everything fading in. Use one of these only when the idea asks for it.

## 3. Compose

- **The opening** states the finding, not the topic, together with the lead figure. Someone who reads only this screen leaves with the answer. The lead figure is drawn for this place, and no section shows it again. A browser breaks a Chinese title in the middle of a phrase: break it yourself where a speaker would pause.
- **Each section** gets the form that its content asks for: a comparison side by side, a sequence along a line, a mechanism as a drawing with its labels beside it, an argument as text with room around it. Two sections in a row that look the same are a missed chance, or a series that the reader should see as one.
- **Text and figure explain each other.** A figure stands where the text needs it, at the size it deserves, and the text says what to see in it.
- Leave out what does not serve the finding. Three figures that count beat eight.

Read `references/figures.md` before you draw, and `references/interaction.md` before you write a script.

## 4. Build

The text stays in the report. You write only the design, in a folder `design` beside it:

| File | Holds |
| --- | --- |
| `style.css` | The whole look. The page brings only resets. |
| `opening.html` | The first screen: the title as `h1`, the finding, the lead figure. Facts in it are facts of the report. |
| `script.js` | Interaction, if there is any. |
| `sources.json` | `{"<address>": {"title", "publisher", "date", "quote"}}`, from your notes. The page shows it when a reader points at the source. |

A figure is a file that the report names: `![what it shows](figures/02-cost.svg)`, or `.html` for one that moves. When its labels get too small on a phone, draw a second one, `figures/02-cost-phone.svg`: the page takes it on narrow screens. Pictures that the opening and the style name by their path go into the page as well. Then:

`node <directory of the skill research-report>/scripts/report.mjs report.md report.html design`

In the page: `.opening` or your own opening, then `nav` with the contents, then `main`, which holds one `section.section` for each second-level heading, with `data-n` from 1. Tables are in `div.table`. The page cannot reach the network, so everything is in these files.

## 5. Look, and look again

`node <directory of this skill>/scripts/look.mjs report.html /tmp/look` takes pictures at desktop and phone width and names what does not fit, and labels that are too small or lie on each other. Repair all that it names. Open them. First the first screen alone: does it say the finding, and would you stay? Then the whole page small: is there a rhythm, or a grey column? Then each figure at full size.

Write down the three weakest places and repair them, the weakest first. Look again. Two rounds are the least; a page that was right the first time was not looked at.

For a page that others will see, show the pictures, without your reasons, to an agent or a model that did not make it, and ask what it understood, what it would remember, and what looks careless. Repair what is true. Do not wait for it longer than about five minutes.

Without a browser here, say in your reply that nobody has seen the page.
