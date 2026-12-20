# Preregistration: Wave 7 (`r14`) — Breaking the Five Harness Ceilings within a `$50.00` Budget

- **Date**: 2026-12-20
- **Branch**: `PanQiWei/browser-use-w7-code-grafting-som` (off `integration/mainline@d796187e78`)
- **Strict Budget Cap**: **`<= $50.00`** (target spend `~$25–$40`: `$0` for engineering & unit/real-host tests, `<$8` for targeted hard-blindspot validation, `~$18–$28` for multi-model benchmark sweeps).

## 1. Root-Cause Diagnosis (`think-ought-vs-is` + `think-higher-order`)

Across `1,284` archived external trajectories, Waves 1–6 hit five structural harness ceilings:
1. **Turn-by-Turn JSON Remote-Control Ceiling (`Odysseys2 30.4% vs 84.6%`)**: `Code.execute` in `run_industry_bench.mjs` omitted `Browser` and `Web.search`, forcing 1 LLM turn per page click instead of 1 `Code` JS loop sweeping 10–20 paginated pages/tabs.
2. **AXTree Non-Semantic UI & Link-Flood Ceiling (`staynb 40%`, `gocalendar 55.6%`, `Google Flights 0/4`, `Booking 1/4`)**:
   - Clickable `<div style="cursor:pointer">`, `[role="gridcell"]` date cells, and inner `StaticText` labels inside clickable containers were either excluded by `OUTLINE_ROLES` or refused as `obscured` (`gocalendar-13` `StaticText "Thursday, July 18"` hit its own parent `<div>`).
   - On link-heavy pages (`Google Flights`), 25 destination `link`s filled the `3,200 B` outline ahead of the actual flight-search `combobox`/`textbox` inputs (`Where from?`, `Where to?`, `Departure`), and `changesBetween` drowned newly opened calendar buttons behind 25 background listing links.
3. **Math/SVG/Image `alt` Blindness & Text-Only Judge Ceiling (`Wolfram Alpha 1/4`)**: `Browser.read(what:'text')` read `document.body.innerText`, which drops `<img alt="11.2">` and `<svg aria-label>` math formulas; and `judgeWebVoyager` passed zero screenshots to the evaluator.
4. **In-Flight Fetch/XHR & Async Timer Premature-Exit Ceiling (`udriver 53.3%`, `omnizon 70%`)**: `#settle()` tracked only DOM mutations, missing in-flight `fetch`/`XHR` requests and leaving transitional `"Searching drivers, please wait..."` states unsettled before `/finish`.

## 2. Coordinated Wave 7 (`r14`) Engineering Package (`$0` LLM Cost)

| Pillar | Owning Module | Exact Mechanism |
| :---: | :--- | :--- |
| **Δ1: Programmable `Code.Browser`** | `bench/external/run_industry_bench.mjs`, `bench/stage2/run_stage2.mjs`, `SKILL.md` v5 | Expose async `Browser.{open,find,read,act,tabs}` + `Web.{search,fetch}` + `Files.{write,read,list}` inside `Code.execute` (`timeout: 45s`, per-script browser call cap `40`), enabling 1-turn programmatic pagination, multi-tab extraction, exact filtering (`>100` reviews, `>4.8` stars), and `_ledger.json` persistence without polluting main context |
| **Δ2: Interactive DOM Grafting, Ancestor Hit-Test, Form-First Priority & Calendar Context** | `browser-host-local/src/page.ts`, `execution/browser/src/outline.ts` | (a) `PROBE_AND_REACH`: allow `top.contains(this)` when clicking an inline text/icon child inside its interactive container; (b) `tree()` DOM grafting: promote visible interactive `generic`/`gridcell` controls (`cursor:pointer`, `onclick`, `tabindex>=0`, `gridcell`) to `button` and contextualize calendar day numbers under nearby Month-Year headers (`"18 (Jul 2024)"`); (c) `prioritized()` & `changesBetween`: rank form inputs (`textbox`, `searchbox`, `combobox`, `listbox`, `checkbox`, `radio`, `switch`, `spinbutton`, `slider`, `dialog`, `alert`, `status`) ahead of bulk `link` lists when `links > 12`, and order `changesBetween` `newlyMounted` via `prioritized()` |
| **Δ3: Informative `<img alt>` Text Projection + Multimodal Judge Alignment** | `browser-host-local/src/page.ts`, `bench/external/run_industry_bench.mjs` | (a) `text()` interleaves informative `<img alt="...">` formulas/values not already present in surrounding `innerText` (directly surfacing Wolfram `"11.2"` and `"d/dx(x^2) = 2 x"`); (b) `judgeWebVoyager` attaches up to 2 trajectory screenshots (`imageDataUrl`) for multimodal verification |
| **Δ4: Network-In-Flight `settle()`** | `browser-host-local/src/page.ts` | Instrument `window.fetch` and `XMLHttpRequest` active counter inside `SETTLE_PROBE` so `#settle()` waits (up to `capMs`) while `active > 0` before requiring `idle >= quietMs` |

## 3. Pre-Declared Verification & `$50` Budget Allocation
1. **Unit & Real-Host Gates (`$0`)**: all `browser` (156+) and `browser-host-local` (115+ fast + new real-host tests for clickable-div grafting, inline-child hit-test, `<img alt>` `read(text)`, and in-flight `fetch` settle) + full workspace `typecheck`, `lint:rules`, `lint:oxlint`, `check:docs`.
2. **Phase A — Targeted Hard-Blindspot Before/After (`~$6–$10`)**:
   - WebVoyager hard failure subset (`Google Flights--0..3`, `Booking--0..3`, `Wolfram Alpha--0..3`, `Allrecipes--0,3`, `Google Map--0,1`: 16 tasks where `r12` scored `3/16 = 18.8%`!).
   - REAL v2 hard failure subset (`staynb`, `gocalendar`, `udriver` failed tasks).
3. **Phase B — Full Benchmark Confirmation Sweep (`~$20–$30`, strict total `<= $50`)**:
   - Odysseys2 14-task full sweep with `Code.Browser` enabled (`GPT-6 Luna` + `Grok 4.7` / `GPT-5.6 Luna` + 6-model tuning representatives).
   - WebVoyager 15-site 6-model tuning / 8-vendor check & WebVoyager 60 update.
