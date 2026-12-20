# Preregistration: Wave 5 (`r12`) — Steepest-Gradient Convergence Checklist (Pi/BrowserCode Mechanisms + Real-Host Verification + Benchmark Integrity)

- **Date**: 2026-12-20
- **Branch**: `PanQiWei/browser-use-w5-pi-mechanisms` (off `integration/mainline@539041a8e1`)
- **Additional Budget**: `$100.00` (+ `$39.11` carry-over = `$139.11` available; strict target spend `<= $100`)
- **Evaluation Protocol (Strict Model Roles)**:
  - **6-Model Tuning Panel**: `claude-sonnet-5.5`, `gpt-6-luna`, `minimax-m4`, `deepseek-v4.1-flash`, `kimi-k3`, `mimo-v2.6-flash`
  - **8-Vendor Tier-2 Final Panel** (for final adoption verification): `claude-opus-5.5`, `gpt-6.2-sol`, `gemini-4-neon`, `grok-4.6`, `deepseek-v4.1`, `kimi-k3`, `minimax-m4`, `mimo-v2.6-flash`

## Wave 5 Steepest-Gradient Convergence Checklist (Ordered by Empirical Leverage)

| Priority | Mechanism / Operator (Source & OMNE Owning Layer) | Root-Cause Evidence from Wave 4 Forensics | Target Benchmark Lift |
| :---: | :--- | :--- | :--- |
| **G1** | **Event-Driven Adaptive `settle(cap=800ms, quiet=80ms)`** (from Browser Use Pi `ax.py:L406`, owned by `browser-host-local/src/page.ts`) | Fixed `15ms`/`30ms` click sleeps & `350ms` nav grace missed async SPA renders on `Wolfram Alpha` (empty answer fields!), `Booking` / `Google Flights` dynamic search results, and `staynb` date popups | **WebVoyager** + **REAL v2** + **Odysseys2** |
| **G2** | **Same-Process Multi-Frame (`iframe`) AXTree Merging** (from Pi `ax.py:L461`, owned by `browser-host-local/src/page.ts`) | `Accessibility.getFullAXTree` without `frameId` is blind to same-process child iframes (embedded calendars, payment/booking widgets, CAPTCHA/dialog panels) | **WebVoyager** + **Odysseys2** + **Hard Internal v3** |
| **G3** | **Compact `<select>` Option Preview + Visible-Text Interleaving in `outline` / `read`** (from Pi `ax.py:L488–605`, owned by `execution/browser/src/outline.ts` & `page.ts`) | `outline` listed `<select>` without options (causing `opendining` / `Booking` guesswork) and forced redundant `open → read` turns on content pages (`Amazon`, `Apple`, `BBC`, `ArXiv`); visible-text filtering also suppresses CSS-hidden prompt injections | **WebVoyager** (`-30%` turns) + **REAL v2** + **Odysseys2** |
| **G4** | **Full-Stack Tool Wiring in Harness (`Web.search` + `Files` + `Code.Browser` + Judge Full-Evidence Integrity)** (inspired by BrowserCode `codemode`/`browser-execute`, owned by `bench/external/run_industry_bench.mjs` + `SKILL.md`) | Wave 4 forensics exposed TWO huge runner bottlenecks: (a) **`Web.search` was rejected (`unsupported`)** in `run_industry_bench.mjs` despite being declared in `Web` schema — breaking `cmub-002..046` & `Google Search` fallback!; (b) `formatTrajectoryForJudge` clipped `Browser.read` to `2,400` chars so `Amazon--0` (where Sonnet ACTUALLY read `4.6 out of 5 stars`) was falsely scored FAIL by WebJudge! | **WebVoyager** (`+20~35pp` true pass rate) + **Odysseys2** (`2×–3×`) |
| **G5** | **Internal Track Difficulty Audit & v3 Hard-Task Diagnostic Suite** (anti-saturation for internal Web Zoo) | Internal Dataset v2.0 `tier2.fresh` hit `100%` on 3 strong models because internal Web Zoo routes lacked multi-iframe, dynamic async settle (`Wolfram`-style), custom date-picker, and multi-page `Browser+Web+Code+Files` research chores | Restores discriminative internal gradient (`<70%` on strong models) to guide Wave 6+ |

## Pre-Declared Verification & Acceptance Gate
1. All code changes pass `pnpm --filter @omne-harness/browser --filter @omne-harness/browser-host-local test:fast`, `typecheck`, `lint:rules`, `lint:oxlint`, `check:docs`.
2. **Stage 0 Latency & Parity**: verify adaptive `settle()` keeps 10-step `act` fast (`<= 800ms`) while eliminating `spaAsyncImmediateUnchanged` / empty-field races on slow async pages.
3. **Controlled Before/After on WebVoyager (60 tasks) & Odysseys2 (14 tasks) + REAL v2 (`opendining` + `staynb` + `udriver` hard sites)** using the 6-model tuning panel first, then **8-vendor Tier-2 final panel** on the adopted `r12` candidate!
