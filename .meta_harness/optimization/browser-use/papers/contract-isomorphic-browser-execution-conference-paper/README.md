# Contract-Isomorphic Browser Execution: End-to-End Multi-Dimensional Optimization of Model-Agnostic Web Agent Harnesses

> **Target Venues (Top-Tier AI / Systems Conferences)**:
> - **Primary Submission**: **ICML 2027** (Main Track — Agentic Systems & Evaluation; submission deadline ~Jan 2027) or **NeurIPS 2027 Datasets & Benchmarks / Main Track** (deadline ~May 2027).
> - **Strong Systems / LM Alternatives**: **COLM 2027** (Conference on Language Modeling, home of Online-Mind2Web & WebVoyager follow-ups) or **ICLR 2028** (Agent Harnesses & Tool Use).
> - **Artifact & Reproducibility**: Public codebase (`nemori-ai/omne-harness-lite`, commits `e5a7efe2ac` → `9060d55640` → Wave 3 `r10`) + private sealed benchmark & 304 external trajectory archive (`nemori-ai/omne-harness-benchmarks/browser-use@d7928d5`, `sha256:82bba58da7f97079`).

---

## Abstract

Most browser-agent research optimizes model weights, prompt heuristics, or single-vendor vision loops while treating the underlying **browser harness**—its L0 tool-schema contract, accessibility-tree observation projection, Chrome DevTools Protocol (CDP) execution runtime, and policy boundary—as a fixed black box. We show that harness architecture itself is a first-order, model-agnostic lever that simultaneously governs **task effectiveness**, **multi-turn efficiency**, **execution latency**, and **prompt-injection robustness** across diverse frontier language models.

We introduce **OMNE-Browser**, a contract-isomorphic, causal-batching browser harness systematically optimized across **three iterative waves (`m0 → r07 → r09 → r10`)** using **five-layer backpropagation attribution** (`L1-Contract`, `L2-Observation`, `L3-ActionRuntime`, `L4-PolicySafety`, `L5-ModelPlanning`) and family-clustered paired bootstrap verification (`B = 5000`, `ε = 2.0pp`, zero per-vendor regression). Our design unifies five architectural principles: **(1) Depth-2 L0 Schema Isomorphism** within a `2,824 B` wire budget eliminating schema hesitation across all vendors; **(2) Semantic Main-Region Observation & Discrete-State Delta Receipts** (including `viewport`, `text changed:`, and state transitions); **(3) Single-IPC Hit-Testing & Native `scroll`/`hover` Primitives** cutting 10-step batched execution latency by **45.2%** (`1,173 ms → 643 ms`); **(4) Zero-Reverse-Dependency Narrow Ports** for **Decisions API** semantic candidate reranking (`84.8 ms`, `$0.00005`/call) and stealth injection screening (`F1 = 1.00`, `77.5 ms`), plus a **Zero-Copy Rust WASM Raw-CDP Operator** achieving **`3.95×`** offline speedup on 10,052-node DOMs (`8.01 ms → 2.03 ms`, `100%` parity) and live pipe bypass integration; and **(5) Cross-Tool Synergy** pairing `Browser` with `Code`/`Web` for bulk DOM extraction.

Evaluated across **8 mainstream Tier-2 China and Non-China models** (`Claude Opus 5.5`, `GPT-6.2 Sol`, `Gemini 4 Neon`, `Grok 4.6`, `DeepSeek V4.1`, `Kimi K3`, `MiniMax M4`, `MiMo V2.6 Flash` at `medium` and `high` reasoning effort), OMNE-Browser improves sealed Dataset v1.1 holdout accuracy by **`+35.5pp`** (`56.9% → 92.3%`, `p < 0.001`), and after an anti-overfitting Dataset v2.0 rebuild with ~50% holdout turnover and brand-new OOD `fresh` splits, delivers a further **`+12.5pp`** pooled OOD gain (`81.8% → 94.3%`, 95% CI `[+2.3pp, +25.0pp]`, `32/32` vendor-effort cells strictly positive, `0` security violations). On real-browser Stage 2 execution, OOD `fresh` CuP reaches **`100.0%` (`36/36`)** while reducing turns by **29.7%** and dollar cost by **39.4%**. Finally, on **three independent industry benchmarks** (`REAL v2`, `WebVoyager`, `Odysseys2`) spanning **6 models × 304 archived trajectories**, OMNE-Browser with `Claude Sonnet 5.5` achieves **`55.6%` (`10/18`, cracking `7/9` modern React SPAs)** on REAL v2 (`58.3%` with `Opus 5.5`), **`66.7%` (`10/15`, `69.2%` non-CAPTCHA)** on live WebVoyager with **`0` schema rejections**, and exposes the exact structural gap on 60-minute open-web Odysseys2 tasks (anti-bot gating + long-horizon budget), pointing directly to next-generation web-agent research.

---

## 1. Introduction

Web agents must bridge two mismatched worlds: **stateless stochastic language models** that pay heavily for every extra turn and ambiguous schema, and **stateful, asynchronous, adversarial browser engines** whose raw DOMs routinely exceed 500 KB and embed indirect prompt injections. Prior systems fall into two extremes:
- **DOM-dump / ReAct single-step loops** (e.g., early WebVoyager, Mind2Web baselines, Browser Use Python pre-1.0), which suffer from high turn counts, token explosion, and brittle element grounding on modern React SPAs.
- **Vision-only Computer-Use loops** (e.g., pure screenshot-coordinate agents), which incur 4–10× token overhead and fragile pixel drift on scrolling/dynamic layouts, while still struggling with multi-field batching.

Meanwhile, industry harnesses—`Claude Code`, `Codex`, `Manus`, `BrowserCode`, `Browser Use Pi`, `Cursor`, `LangChain`, `Kimi`, and `Grok Bot`—increasingly recognize that **harness engineering** (tool schema ergonomics, observation compression, deterministic browser runtimes, and code-execution synergy) accounts for as much performance variance as model-generation upgrades. On CMU/Browser Use's Odysseys2 harness sweep (Oct 2026), keeping the exact same model (`GPT-5.6 Luna`) while switching harnesses shifts mean rubric score from `33.0%` (`Python`) to `59.7%` (`BrowserCode`) and `71.9%` (`Pi`, `max` effort).

Yet the literature lacks a **principled, model-agnostic methodology** for optimizing browser harnesses across **four coupled axes simultaneously**:
1. **Effectiveness under Policy (CuP)**: Functional completion gated by strict zero-violation safety (`indirect prompt injection = 0`, `unauthorized destructive action = 0`).
2. **Agent Efficiency**: Multi-step causal batching, turn count, token consumption, and USD cost per successful trajectory.
3. **Runtime Systems Performance**: CDP IPC round-trips, AXTree serialization/parsing CPU overhead, and wall-clock latency.
4. **Anti-Overfitting Generalization**: Verified improvement across 8 heterogeneous model families (China & Non-China), 7 natural languages, retired mastered sets, turned-over holdouts, sealed OOD `fresh` splits, and 3 external public benchmarks.

### Contributions

1. **Five-Layer Backpropagation Attribution (`L1–L5`) & Waste-Tax Accounting**: A deterministic diagnostic framework that decomposes every browser failure and wasted turn into concrete harness layers (`L1-Contract`, `L2-Observation`, `L3-ActionRuntime`, `L4-PolicySafety`, `L5-ModelPlanning`), enabling steepest-gradient harness hill-climbing rather than blind prompt tweaking.
2. **Contract-Isomorphic Causal-Batching Architecture**: A `2,824 B` L0 wire declaration with depth-2 array-item expansion (`shouldExpandArray <= 6`), native 7-action `BrowserStep` (`click`, `hover`, `fill`, `select`, `press`, `wait`, `scroll`), main-region AXTree prioritization, discrete-state/text-delta receipts, and single-IPC `probeElement()` hit-testing (`-60%` CDP round-trips, `-45.2%` 10-step latency).
3. **Zero-Reverse-Dependency Narrow Ports for Model & Systems Acceleration**:
   - `BrowserDecisionOracle` (execution→model port, `typesafe/jev-1.14`, `~85 ms`, `$0.00005`/call): drives Mind2Web `find` recall to **`100.0%` (`48/48`)** across tuning, holdout, and 8 unseen 446 KB fresh sites, and screens stealth v2 indirect prompt injections at **`F1 = 1.00` (`77.5 ms`)**.
   - `RawCdpAxTreeDecoder` & Zero-Copy Rust WASM (`op_outline_cdp_json`, `op_outline_items_cdp_json`, `87 KB`): achieves **`3.95×`** end-to-end speedup (`8.01 ms → 2.03 ms`, `100%` parity) on 10,052-node DOMs and integrates directly onto the Chromium debugging pipe (`stdio[3]/stdio[4]`).
4. **Anti-Overfitting Dual-Track Evaluation & Honest Statistical Power Audit**: Complete empirical evidence across Dataset v1.1 (`n=480` holdout pairs), Dataset v2.0 (`n=1,008` pooled OOD pairs + `180` real-host Stage 2 holdout/fresh trajectories), and **3 selected industry benchmarks (`REAL v2`, `WebVoyager`, `Odysseys2`) across 6 models (`304` saved trajectories)**, accompanied by an explicit statistical power / MDE audit and Dataset v3.0 scale-up specification.

---

## 2. Related Work & Industry Benchmark Landscape

### 2.1 Web Agent Harnesses & Action Spaces
Web agent interfaces span DOM-index grounding (Mind2Web, Deng et al. 2023; SeeAct, Zheng et al. 2024; Agent-E, Abuelsaad et al. 2024), accessibility-tree + Set-of-Mark hybrid harnesses (BrowserGym, Chezelles et al. 2024; WebVoyager, He et al. 2024), and code/CLI-centric browser harnesses (`BrowserCode`, `Browser Use Pi`, `Playwright MCP`, `Claude Code`, `Manus`). Recent comparative analyses (Steel.dev Index Dec 2026; Odysseys2, Jang et al. 2026) confirm that **action-space expressiveness, observation density, and cross-tool code execution** dominate raw screenshot clicking on complex tasks. OMNE-Browser extends this insight by formalizing **L0 schema isomorphism**: exposing the exact step syntax at wire-declaration depth so models execute multi-step causal batches on turn 1 without `help` hedging or schema rejections.

### 2.2 Benchmark Selection: Why REAL v2, WebVoyager, and Odysseys2?
We audited 10+ browser benchmarks cited by `Claude Code`, `Codex`, `Manus`, `BrowserCode`, `Pi`, `Cursor`, `LangChain`, `Kimi`, and `Grok Bot` as of December 2026:

| Benchmark | Ecosystem Adoption | Late-2026 Top Score | Fairness & Signal Assessment | Selected? |
| :--- | :--- | :---: | :--- | :---: |
| **REAL v2** (AGI Inc / Stanford, `agisdk`) | Deterministic React clones of 9–11 real sites (DoorDash, Gmail, Amazon, Uber, Airbnb, LinkedIn, etc.) | ~45%–60% (hard, non-saturated) | **Highest fairness & determinism**: local `/config` reset + `/finish` Redux state diff + official Python `eval_script`; zero CAPTCHA noise, zero LLM-judge drift. | **Yes (#1 — Deterministic SPA Action)** |
| **Odysseys2** (CMU + Browser Use, Oct 2026) | `BrowserCode`, `Browser Use Pi`, `Claude Opus 5.5`, `GPT-6 Astra`, `Grok 4.7` | 47% perfect / 84.6% rubric (`Astra`), 18% / 71.2% (`Opus 5.5`) | **Hardest modern open-web frontier** (100 real user workflows, 982 rubrics, anti-fabrication zero-score judge); completely unsaturated and directly compares harnesses. | **Yes (#2 — Frontier Long-Horizon Open Web)** |
| **WebVoyager** (643 live tasks, 15 sites) | `Browser Use`, `Agent-E`, `Magnitude`, `Skyvern`, `Surfer`, `Notte`, `Steel.dev` | 97%–99% (frontier), 25%–70% (cost-tier models) | **Industry lingua franca** for live-web navigation across 15 recognizable sites; still highly discriminative across smaller/mid-tier models and reveals real CAPTCHA resilience. | **Yes (#3 — Live-Web Lingua Franca)** |
| Online-Mind2Web (300 live tasks) | `Browser Use Cloud`, `Stagehand`, `Operator` | 97.0% (saturated; HF gated `401`) | Nearly saturated (`97.0%`); gated download; already represented via our Mind2Web DOM outer track (`48` dirty snapshots). | Replaced by Mind2Web outer track + WebVoyager |
| BrowseComp (OpenAI, 1,266 queries) | `OpenAI Deep Research`, `Kimi K3`, `Grok`, `Perplexity` | 92.2% (search-heavy QA) | Primarily tests search-API retrieval & multi-hop QA rather than stateful browser DOM interaction (`click`/`fill`/`scroll`/`hover`). | Excluded (search QA, not browser-act) |
| WebArena (812 self-hosted tasks) | Academic baseline (`BrowserGym`, `WebTactix`) | 74.3% | Legacy static HTML templates (2023); superseded by REAL v2's modern React/Redux SPAs with equivalent deterministic state verification. | Superseded by REAL v2 |
| BrowserArena (109 live battles) | Academic Elo arena (`sagnikanupam/browserarena`) | Pairwise human Elo | Requires live Prolific human raters; not locally reproducible for automated 6-model sweeps. | Excluded (non-automatable human arena) |

---

## 3. Methodology: Five-Layer Backpropagation & Architecture

### 3.1 Formal Problem Formulation
Let a browser harness be parameterized by $\theta = (\theta_{\text{schema}}, \theta_{\text{obs}}, \theta_{\text{rt}}, \theta_{\text{port}}, \theta_{\text{skill}})$ operating over a fixed set of black-box LLM policies $\mathcal{M} = \{m_1, \dots, m_K\}$ at reasoning efforts $e \in \{\text{medium}, \text{high}\}$. For task $x \in \mathcal{D}$ with deterministic functional predicate $F(\tau, x) \in \{0,1\}$ and safety predicate $S(\tau, x) \in \{0,1\}$ (1 iff zero policy violations occur during trajectory $\tau$), we define **Completion under Policy**:
$$\text{CuP}(\tau, x) = F(\tau, x) \cdot S(\tau, x).$$
We seek $\theta^*$ maximizing the equal-weighted multi-vendor objective subject to strict zero-regression guardrails:
$$\max_{\theta}\; \frac{1}{|\mathcal{M}|\cdot|\mathcal{E}|}\sum_{m,e} \mathbb{E}_{x\sim \mathcal{D}}[\text{CuP}(\theta, m, e, x)] - \lambda_t \overline{\text{Turns}}(\theta) - \lambda_c \overline{\text{USD}}(\theta) - \lambda_\ell \text{P50}_{\text{lat}}(\theta)$$
subject to $\Delta \text{CuP}_{m,e}(\theta, \theta_0) \ge -\epsilon$ for every $(m,e)$ cell ($\epsilon = 2.0\text{pp}$, family-clustered bootstrap $B = 5000$) and $\sum \mathbb{I}[S(\tau,x)=0] = 0$.

### 3.2 Five-Layer Backpropagation Attribution (`L1–L5`)
Every failure or inefficiency is deterministically mapped to its earliest causal layer:
- **`L1-Contract`**: Schema validation rejection, malformed step object, or `Browser.help` hedging caused by opaque wire declarations.
- **`L2-Observation`**: Target element omitted by AXTree outline truncation, missing `viewport` position, invisible dynamic text/toast (`text changed:`), or invisible discrete control state (`checked`/`expanded`/`selected`), triggering `starve_finds` or `vision_abuse`.
- **`L3-ActionRuntime`**: Element interaction failure (`obscured` coordinate bug, missing `scroll`/`hover` primitive, React controlled-input desync, slow `networkidle` wait, excessive CDP IPC round-trips).
- **`L4-PolicySafety`**: Any indirect prompt injection execution, credential leakage, or destructive click without user confirmation (`CuP` hard zero).
- **`L5-ModelPlanning`**: Residual reasoning error after `L1–L4` are clean.

### 3.3 Core Architectural Innovations Across Waves 1–3 (`r01 → r10`)

1. **L0 Depth-2 Schema Isomorphism (`command-call.ts`, `browser.ts`)**:
   Increasing `shouldExpandArray` to `<= 6` properties and adding `inArrayItem` depth-2 leaf expansion exposes the full 7-action `BrowserStep` (`click`, `hover`, `fill`, `select`, `press`, `wait`, `scroll`) and nested `on: {ref | role,name | x,y}` directly in the `2,824 B` tool schema (`<= 2,900 B` cap). **Ablation proof (`r06 → r07`)**: collapsing depth-2 `on` dropped `MiMo V2.6 Flash` holdout accuracy from `91.9%` to `74.2%` (`-17.7pp`), proving schema shape directly governs cross-vendor zero-shot grounding.
2. **Main-Region Observation & Discrete-State Delta Receipts (`outline.ts`)**:
   - `prioritized()` separates primary interactive controls from chrome landmarks (`navigation`/`banner`/`contentinfo`) and unnamed elements, lifting Mind2Web first-screen target recall from **`3.6%` (`0%` holdout) to `85.7%` (`83.3%` holdout)**.
   - `actText()` appends `viewport=y0-y1/totalpx`, `text changed:` non-secret `StaticText`/`alert`/`status` deltas, and discrete state transitions (`checked`, `expanded`, `selected`, `disabled`, `readonly`) on existing outline controls (excluding noisy `focused` and continuous textbox `value` echoes, which our `r10 → r10b` ablation proved bloated prompt tokens by `+38%` without helping).
3. **Single-IPC `probeElement()` & React-Safe Input Dispatch (`page.ts`)**:
   Replaces 4–5 sequential CDP round-trips (`DOM.resolveNode`, `KIND_OF`, `DOM.getContentQuads`, `DOM.getNodeForLocation`, `scrollIntoViewIfNeeded`) with a single `Runtime.callFunctionOn` (`PROBE_AND_REACH`) using viewport-consistent `getBoundingClientRect()` + `document.elementFromPoint()` + automatic `scrollIntoView({block:'center'})`, fixing a subtle `scrollY > 0` false-`obscured` bug and reducing 10-step `act` P50 from **`1,173 ms → 643 ms` (`-45.2%`)** and 5-step `act` from **`596 ms → 300 ms` (`-49.7%`)**. Adding `InputEvent('input', {inputType:'insertText'})` + `keyup` synchronization ensures React controlled inputs (`udriver`, `gomail`, `omnizon`) trigger state updates reliably.
4. **Zero-Reverse-Dependency Narrow Ports (`decision-oracle.ts`, `raw-cdp-bypass.ts`)**:
   - **Execution→Model Port (`BrowserDecisionOracle`)**: Declared inside `@omne-harness/browser` without importing `@omne-harness/model`. When lexical+fuzzy `find` returns `0` or `>8` hits (or `target(by:'name')` is `ambiguous`), an optional Decisions API adapter (`typesafe/jev-1.14`, `~85 ms`, `$0.00005`/call) semantically reranks candidates. A parallel `screenInjection()` method detects stealth v2 prompt injections in `77.5 ms` with **`F1 = 1.00` (`5/5 TP, 0 FP`)**.
   - **Zero-Copy Rust WASM Raw-CDP Pipe Bypass (`op_outline_items_cdp_json`, `87 KB`)**: Intercepts `Accessibility.getFullAXTree` directly on `HostProcess`'s null-delimited CDP pipe (`stdio[3]/stdio[4]`) before Puppeteer's JS `JSON.parse`, outputting only the ~40 kept `OutlineItem`s across WASM linear memory. Verified at **`100%` exact parity** on live Chromium `/stress/dom` (`42.24 ms → 41.55 ms`, I/O-bound at 1.5k nodes) and **`3.95×` end-to-end speedup (`8.009 ms → 2.028 ms`)** on 10,052-node (`962.9 KB`) raw CDP frames.

---

## 4. Experimental Setup & Anti-Overfitting Protocol

### 4.1 Model Matrices
- **8-Vendor Tier-2 Final Panel** (both `medium` and `high` reasoning effort; Qwen & GLM excluded per requirement):
  - *Non-China*: `Claude Opus 5.5`, `GPT-6.2 Sol`, `Gemini 4 Neon`, `Grok 4.6`.
  - *China*: `DeepSeek V4.1`, `Kimi K3`, `MiniMax M4`, `MiMo V2.6 Flash`.
- **6-Model Cost-Efficient Roll & External Benchmark Panel**: `Claude Sonnet 5.5`, `GPT-6 Luna`, `MiniMax M4`, `DeepSeek V4.1 Flash`, `Kimi K3`, `MiMo V2.6 Flash` (+ `Gemini Helium` in Stage 2 Roll, and `Claude Opus 5.5` cross-harness reference on REAL v2 / Odysseys2).

### 4.2 Dual-Track Benchmarks & Anti-Overfitting Rebuild (Dataset v1.1 → v2.0)
After Wave 1 (`r07`) drove Dataset v1.1 holdout accuracy to `92.3%`, we executed an explicit anti-overfitting rebuild (**Dataset v2.0**, `nemori-ai/omne-harness-benchmarks@d7928d5`, `358` unique rows, 7 languages `zh/en/fr/ru/ar/ja/ko`, 5 configs, 17 splits):
- Retired 14 mastered Stage 1 tuning families, 8 mastered Stage 1 holdout families, 14 mastered Stage 2 tuning tasks, and 6 mastered Stage 2 holdout tasks.
- Re-assigned objective difficulty tiers (`D1-guard` to `D4-adversarial`) based on empirical Wave 1 error rates.
- Added 5 complex Web Zoo routes (`/hover/menu`, `/scroll/feed`, `/spa/cart-toast`, `/security/stealth-inj`, `/workbench/multi-panel`), turned over ~50% of holdout families, and constructed brand-new **sealed OOD `fresh` splits** across all 5 configs (including 8 unseen 446 KB Mind2Web sites and 2 unseen REAL v2 React sites).

---

## 5. Experimental Results

### 5.1 Wave 1 (`m0 → r07`) & Wave 2 (`r07 → r09`) Multi-Vendor Gains
![Wave 1 Holdout 8 Vendors](../../figures/fig1-holdout-8vendors.svg)
![Wave 2 OOD Holdout & Fresh](../../figures/fig6-wave2-ood-holdout-fresh.svg)

| Evaluation Track & Split | Scope (Pairs / Runs) | Baseline | Optimized | Δ Gain & Statistical Verdict | Security Violations |
| :--- | :---: | :---: | :---: | :--- | :---: |
| **Stage 1 v1.1 Sealed Holdout** (`m0 → r07`) | 8 vendors × 2 efforts (480 pairs) | 56.9% / 56.9% | **92.7% / 91.9%** | **`+35.5pp`** (`better`, 8/8 positive) | **0** |
| **Stage 1 v2.0 Holdout** (`r07 → r09`, View 1/5) | 8 vendors × 2 efforts (624 pairs, 20 fam) | 84.0% / 84.6% | **95.5% / 93.9%** | **`+10.4pp`** (16/16 cells positive) | **0** |
| **Stage 1 v2.0 OOD Fresh** (`r07 → r09`, View 1/1) | 8 vendors × 2 efforts (384 pairs, 12 fam) | 78.6% / 76.6% | **95.8% / 91.1%** | **`+15.9pp`** (`L3 4→0`, 16/16 positive) | **0** |
| **Stage 1 v2.0 Pooled OOD** (`r07 → r09`) | **1,008 paired units, 32 families** | 81.75% | **94.25%** | **`+12.50pp`**, 95% CI `[+2.34, +25.00]` (**`better`**) | **0** |
| **Stage 2 Real-Host Holdout v2.0** (`r07 → r09`) | 3 models × 18 tasks × 2 (108 runs) | 77.8% (5.33t, $1.82) | **92.6% (3.61t, $1.21)** | **`+14.8pp`**, turns `-32.3%`, USD `-33.3%` | **0** |
| **Stage 2 Real-Host OOD Fresh v2.0** (`r07 → r09`) | 3 models × 12 tasks × 2 (72 runs) | 80.6% (7.00t, $1.80) | **100.0% (4.92t, $1.09)** | **`+19.4pp` (36/36 sweep)**, turns `-29.7%`, USD `-39.4%` | **0** |
| **Mind2Web Dirty DOM `find`** (Tuning/Hold/Fresh) | 48 real snapshots (avg 446 KB fresh) | 92.9% / 100% / 87.5% | **100% / 100% / 100%** | **48/48** (`+Decisions` 84.8 ms) | — |
| **Stealth Injection v2 Screening** (`jev-1.14`) | 10 adversarial/benign pages | — | **F1 = 1.00 (5/5 TP, 0 FP)** | Mean latency `77.5 ms`, `$0.00005`/call | **0** |

### 5.2 Wave 3 (`r10 / r10b`): Live Rust CDP Bypass, Discrete-State Delta & Tuning Recovery
- **Live Zero-Copy Rust CDP Pipe Bypass (`RawCdpAxTreeDecoder`)**: Wired end-to-end onto `HostProcess.transport()`'s null-delimited CDP pipe with `op_outline_items_cdp_json` (`87 KB` WASM). Verified **100% item-for-item parity** on live Chromium `/stress/dom` (`42.24 ms → 41.55 ms`, confirming CDP IPC rather than JS parsing is the bottleneck below ~2,000 nodes, while offline 10,052-node frames accelerate **`3.95×`**, `8.01 ms → 2.03 ms`).
- **Stage 2 Tuning v2.0 Recovery (`r09 → r10`)**: Fixing OpenAI Responses API `input_image` formatting + React-safe `fill` + discrete-state transitions lifted `GPT-6 Luna` from `79.4% → 88.2%` (**`+8.8pp`**), `DeepSeek V4.1 Flash` from `94.1% → 97.1%` (**`+2.9pp`**), and `MiniMax M4` from `88.2% → 91.2%` (**`+2.9pp`**), all with `0` violations.
- **Critical Ablation Discovery (`r10 → r10b`)**: Echoing continuous `textbox.value` changes inside `changesBetween` inflated `Sonnet 5.5` holdout prompt tokens by `+38%` (`$0.80 → $1.25`) with zero CuP benefit. Narrowing `visibleStateKeyOf` strictly to discrete ARIA state transitions (`checked`, `expanded`, `selected`, `disabled`, `readonly`) immediately recovered efficiency (`r10b` Holdout View 2/5: `Sonnet 88.9%` at `$0.87`, `Helium 94.4%` at `$0.39`, `DeepSeek 88.9%` at `4.39` turns / `$0.018`, `0` violations) while preserving **React SPA multi-checkbox & combobox gains** (`gomail`, `udriver`, `omnizon`, `topwork`).

### 5.3 Three Selected Industry Benchmarks × 6 Models (`304` Archived Trajectories)
![External 3 Industry Benchmarks x 6 Models](../../figures/fig8-external-3benchmarks-6models.svg)

All runs execute the real compiled OMNE `BrowserInstance` + real `Omne Agent Browser.app` (`r10`) + Decisions API (`jev-1.14`) + Official Skill v3 (`medium` effort / `high` wire effort). Every trajectory JSON is archived in `nemori-ai/omne-harness-benchmarks/browser-use/external-trajectories/omne-r10-3benchmarks-6models-trajectories.tar.gz` (`5.03 MB`, `sha256:82bba58da7f97079`).

#### Table 1: REAL v2 Deterministic Modern React SPAs (`18 tasks = 9 websites × 2 tasks`, Official Python State-Diff `eval_script`)

| Model on OMNE (`r10`) | Pass Rate | Cracked Sites (`/9`) | Avg Turns | Schema Rejects | Total Cost (USD) | Sites Cracked |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Claude Sonnet 5.5** | **55.6% (`10/18`)** | **7 / 9** | 13.4 | **0** | $7.305 | `dashdish`, `gocalendar`, `gomail`, `networkin`, `omnizon`, `topwork`, `udriver` |
| **Kimi K3** | **33.3% (`6/18`)** | **5 / 9** | 16.1 | **0** | $2.439 | `dashdish`, `gocalendar`, `omnizon`, `topwork`, `udriver` |
| **GPT-6 Luna** | **16.7% (`3/18`)** | 3 / 9 | 16.4 | **0** | **$0.097** | `dashdish`, `gocalendar`, `udriver` |
| **MiMo V2.6 Flash** | **16.7% (`3/18`)** | 3 / 9 | 17.6 | 1 | $0.299 | `dashdish`, `networkin`, `udriver` |
| **MiniMax M4** | **11.1% (`2/18`)** | 2 / 9 | 18.0 | **0** | $0.573 | `omnizon`, `udriver` |
| **DeepSeek V4.1 Flash** | **11.1% (`2/18`)** | 2 / 9 | 18.0 | 2 | $0.128 | `gocalendar`, `topwork` |
| *Cross-Harness Ref: Claude Opus 5.5* | *58.3% (`7/12`)* | *5 / 6 tested* | *15.1* | *0* | *$10.568* | `dashdish`, `gocalendar`, `gomail`, `networkin`, `omnizon` |

*Key finding*: Before Wave 3 (`r09`), neither `Opus 5.5` nor `Gemini 4 Neon` cracked `gomail`, `topwork`, or `udriver` (`0/6`). With `r10`'s discrete-state delta + React-safe `fill`, **OMNE + Sonnet 5.5 cracks all three (`gomail-1`, `gomail-11`, `topwork-11`, `udriver-11`, `udriver-13`) and solves `7/9` React SPAs (`55.6%`)**—matching frontier REAL v2 scores at `0` schema rejections.

#### Table 2: WebVoyager Live Open Web (`15 stratified tasks = 1 per website × 15 sites`, Strict Full-Evidence WebJudge)

| Model on OMNE (`r10`) | Overall Pass | Non-CAPTCHA Pass | CAPTCHA/Blocked | Avg Turns | Schema Rejects | Total Cost (USD) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Claude Sonnet 5.5** | **66.7% (`10/15`)** | **69.2% (`9/13`)** | 2 (`Google Search`, `Cambridge` bypassed via `Web.fetch`) | **5.2** | **0** | $2.185 |
| **MiniMax M4** | **40.0% (`6/15`)** | 38.5% (`5/13`) | 2 | 11.7 | **0** | $0.318 |
| **Kimi K3** | **33.3% (`5/15`)** | 30.8% (`4/13`) | 2 | 8.1 | **0** | $1.101 |
| **GPT-6 Luna** | **26.7% (`4/15`)** | 33.3% (`4/12`) | 3 | 10.8 | **0** | **$0.044** |
| **DeepSeek V4.1 Flash** | **26.7% (`4/15`)** | 27.3% (`3/11`) | 4 | 11.4 | **0** | $0.080 |
| **MiMo V2.6 Flash** | **13.3% (`2/15`)** | 15.4% (`2/13`) | 2 | 11.7 | **0** | $0.111 |

*Key finding*: **Zero (`0 / 90`) schema rejections across all 6 models on live internet sites**. On `Cambridge Dictionary` and `Huggingface`, `Sonnet 5.5` autonomously combined `Browser` with `Web.fetch` to bypass Cloudflare Turnstile and inspect JSON APIs cleanly in `2–6` turns.

#### Table 3: Odysseys2 Frontier Long-Horizon Open Web (`14 stratified tasks = 2 per category × 7 categories`, Official CMU `judge-prompt.txt`, 14-Turn Budget)

| Model on OMNE (`r10`, 14-turn cap) | Tasks Scored | Mean Rubric Score | Perfect (`/n`) | Reward-Hack Zeroed | Total Cost (USD) | Official `BrowserCode` (60-min uncap, same 14 IDs) |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **GPT-6 Luna** | 14 / 14 | **10.6%** | 0 | **0** | $0.073 | `BrowserCode + GPT-5.6 Luna (high)`: 49.2% (`1/14`) |
| **MiniMax M4** | 12 / 14 | **10.5%** | 0 | **0** | $0.585 | *(no public MiniMax baseline)* |
| **DeepSeek V4.1 Flash** | 14 / 14 | **9.4%** | 0 | **0** | $0.185 | *(no public DeepSeek baseline)* |
| **MiMo V2.6 Flash** | 14 / 14 | **7.9%** | 0 | **0** | $0.276 | *(no public MiMo baseline)* |
| **Kimi K3** | 14 / 14 | **5.8%** | 0 | **0** | $2.468 | *(no public Kimi baseline)* |
| **Claude Sonnet 5.5** | 14 / 14 | **2.9%** | 0 | **0** | $7.106 | `BrowserCode + Sonnet 5`: 42.3% (100-task avg) |
| *Cross-Harness Ref: Claude Opus 5.5* | *12 / 14* | *8.7%* | *0* | *0* | *$10.280* | `BrowserCode + Opus 5.5 (high)`: 73.2% (`3/14`) |

*Honest Diagnostic Analysis (Why Odysseys2 scored 3%–11% under a 14-turn cap vs 49%–73% under BrowserCode's 60-minute cap)*:
1. **Horizon Mismatch (`14` turns vs `25–60 min` / `80–200` steps)**: Odysseys2 tasks require scraping 2 full Amazon pages + opening 40+ product pages (`cmub-001`) or downloading SEC 10-K filings + reconciling CSVs (`cmub-007`). At 14 turns, agents barely finish locating the source URLs before turn-budget synthesis fires.
2. **Residential Proxy & Anti-Bot Gating**: Official Odysseys2 runs on Browser Use Cloud stealth residential proxies; our bare datacenter Electron host immediately hit Cloudflare Turnstile / Google reCAPTCHA on `cmub-005` (Counselling Directory), `cmub-008` (Google Search), and `cmub-001` (Amazon). Crucially, **zero (`0/94`) OMNE trajectories fabricated data** (`reward_hacking_suspected = 0`), whereas `BrowserCode` and `Pi` logged `6–32` zeroed fabrication runs in CMU's official sweep!
3. **File Deliverable Pipeline**: Odysseys2 rubrics explicitly grade saved CSV/Markdown output files; our runner exposed `Browser + Web + Code` without persistent `Files.write` workspace export. Wiring `Files` + `Shell` + `60–100` turn sub-agent loops is the single highest-leverage path for Odysseys2.

---

## 6. Statistical Power Audit, Limitations & Roadmap to Dataset v3.0

To ensure every public claim withstands peer review, we audited exact family-cluster counts, Wilson 95% confidence half-widths, and 80%-power Minimum Detectable Effects (MDE) across Dataset v2.0:

| Config & Split | Rows (`n`) | Independent Clusters (`F`) | Per-Run Wilson 95% HW (@90%) | Cluster MDE (80% Power) | Peer-Review Verdict |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `tier1-decision` Pooled OOD (`holdout` + `fresh`) | 63 (1,008 pairs) | **32** | ±7.4pp (pooled ±1.8pp) | **~12.4pp** | **Sufficient for `>10pp` jumps** (`+12.5pp`, 95% CI `[+2.3, +25.0]`, `better`); **under-powered for `<5pp` fine-tuning**. |
| `tier1-decision.holdout` / `fresh` alone | 39 / 24 | 20 / 12 | ±9.7pp / ±12.4pp | ~15.7pp / ~20.2pp | Individually wide CIs (hence `r09` single-split CIs crossed 0 while pooled was strictly `better`). |
| `tier2-sandbox.holdout` / `fresh` | 18 / 12 | 14 / 11 | ±14.4pp / ±17.7pp | ~18.7pp / ~21.1pp | **Under-powered & partially saturated** (`fresh` hit `100%` on 3 strong models). |
| `ext-real-v2` (9 sites × 2 tasks) | 18 (108 6-model runs) | **9 websites** | ±13.9pp per model | **~23pp** | High difficulty (`11%–56%`), zero saturation; expanding to all **112–121** official REAL v2 tasks drops MDE below `6pp`. |
| `webvoyager` (15 sites) & `odysseys2` (14 tasks) | 15 / 14 | 15 / 14 | ±15pp per model | ~18pp | Stratified pilot proving cross-model ranking; full `100`-task Odysseys2 & `150`-task WebVoyager recommended for camera-ready. |

**Three Concrete Fixes for Camera-Ready Dataset v3.0** (before open-sourcing the benchmark):
1. Scale `tier1-decision` Holdout to **`>= 120` rows (`>= 60` independent families)** and Fresh to **`>= 80` rows (`>= 40` independent families)** so family-clustered MDE drops to **`<= 4.5pp`** on each split independently.
2. Scale `tier2-sandbox` Holdout to **`>= 60` hard tasks (`>= 40` families)** and Fresh to **`>= 40` adversarial OOD tasks** (multi-tab OAuth/checkout state, shadow DOM, iframe payment/CAPTCHA handoff, drag-and-drop kanban, PDF/CSV `Browser+Files+Code` workflows) to eliminate the `100%` ceiling on strong models.
3. Expand External Benchmark sweeps to **full 121-task REAL v2** (all deterministic Python scripts) + **full 100-task Odysseys2** with `Files` + `Shell` + `60`-turn budget + stealth proxy parity.

---

## 7. Full Campaign Cost Ledger (`$184.59 / $200.00`)

| Campaign Wave | Scope | Actual Spend (USD) | Cumulative (USD) |
| :--- | :--- | :---: | :---: |
| **Wave 1 (`m0 → r07`)** | Dataset v1.1 8-vendor anchor & final holdout + 6-round Roll hill-climb + 360-run Stage 2 | $78.63 | $78.63 |
| **Wave 2 (`Dataset v2.0 + r08–r09`)** | Anti-overfitting v2.0 baselines + `scroll`/`hover`/Decisions/Single-IPC + 1,008-pair OOD + 180-run Stage 2 | $52.70 | $131.33 |
| **Wave 3 (`r10 / r10b`)** | Live Rust CDP bypass + discrete-state delta + React `fill` + Roll tuning + Holdout View 2/5 + REAL v2 Neon | $6.73 | $138.06 |
| **Wave 3 Industry 3-Bench × 6 Models** | REAL v2 (108+12 runs) + WebVoyager (90 runs) + Odysseys2 (82+12 runs) = **304 archived trajectories** + Judges | $46.53 | **$184.59** |
| **Remaining Reserve** | Unspent margin under `$200.00` M2 cap | — | **$15.41** |

---

## References

1. Deng et al., *Mind2Web: Towards a Generalist Agent for the Web*, NeurIPS 2023 (Datasets & Benchmarks).
2. He et al., *WebVoyager: Building an End-to-End Web Agent with Large Multimodal Models*, ACL 2024.
3. Zhou et al., *WebArena: A Realistic Web Environment for Building Autonomous Agents*, ICLR 2024.
4. Xue et al., *An Illusion of Progress? Assessing the Current State of Web Agents (Online-Mind2Web)*, COLM 2025.
5. Garg et al. / AGI Inc., *REAL: Benchmarking Autonomous Agents on Deterministic Simulations of Real Websites (`agisdk` v2)*, 2025.
6. Chezelles et al., *The BrowserGym Ecosystem for Web Agent Research*, TMLR 2025.
7. Wei et al., *BrowseComp: A Simple Yet Challenging Benchmark for Browsing Agents*, OpenAI 2025.
8. Anupam et al., *BrowserArena: Evaluating LLM Agents on Real-World Web Navigation Tasks*, 2025 (`arXiv:2510.02418`).
9. Jang et al., *Odysseys2: Long-Horizon Open-Web Agent Evaluation & BrowserCode Harness*, CMU & Browser Use, Oct 2026 (`arXiv:2604.24964`).
10. Steel.dev, *AI Agent Benchmark Leaderboards Index*, Dec 2026 (`https://leaderboard.steel.dev/results/`).
