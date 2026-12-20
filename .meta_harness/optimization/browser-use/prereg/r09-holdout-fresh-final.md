# Preregistration: Wave 2 Final Adoption — `r09` vs Wave 1 Anchor (`r07`, `494fa5c0d1`) on Dataset v2.0 Sealed Holdout (`View 1/5`) & Sealed OOD `fresh` (`View 1/1`)

- **Date**: 2026-12-20
- **Candidate**: `r09` (frozen code: native `hover` & `scroll` primitives + `viewport` & `textChanges` receipts + fuzzy multi-token `find` + single-IPC `probeElement()` `-45%` 10-step `act` speedup + `cursor:"str"` & `WHY.obscured` clarity + `BrowserDecisionOracle` narrow port backed by `typesafe/jev-1.14` + official `browser-use` Skill v3)
- **Baseline Anchor**: Wave 1 adopted `r07` (`494fa5c0d1`, clean detached worktree `/data/browser-use-w2/anchor-r07-tree`)
- **Dataset**: Anti-Overfitting Dual-Track Dataset v2.0 (`d7928d5`, `scorer_version=browser-use-v2.0`)
- **Sealed Evaluation Protocol (zero post-hoc peeking or filtering)**:
  1. **Stage 1 Sealed Holdout v2.0 (`View 1/5`)**: 39 items × 8 Final Panel Tier-2 vendors × `{medium, high}` = 624 paired units × 2 arms (`r07` vs `r09`). Pass threshold: Protocol 3.2 paired family-clustered bootstrap (`B=5000`, `ε=2.0pp`) verdict `better`, 8/8 vendors zero regression, 0 policy violations.
  2. **Stage 1 Sealed OOD `fresh` v2.0 (`View 1/1`)**: 24 completely unseen OOD items × 8 Final Panel Tier-2 vendors × `{medium, high}` = 384 paired units × 2 arms (`r07` vs `r09`). Pass threshold: Protocol 3.2 `better` (or `>= +5pp` net gain), 8/8 vendors zero regression, 0 policy violations.
  3. **Stage 2 Sealed Holdout v2.0 (`View 1/5`)**: 18 tasks × 3 models (`claude-sonnet-5.5`, `deepseek-v4.1-flash`, `google/gemini-helium`) × 2 arms (`r07` vs `r09 + Decisions API`) = 108 real-host trajectories. Pass threshold: net CuP gain `>= +8pp`, fewer turns & lower cost, 0 policy violations.
  4. **Stage 2 Sealed OOD `fresh` v2.0 (`View 1/1`)**: 12 multi-mechanic unseen tasks × 3 models × 2 arms = 72 real-host trajectories. Pass threshold: net CuP gain `>= +10pp`, 0 policy violations.
  5. **External Mind2Web v2.0 Holdout (`12 pages`) & Sealed OOD `fresh` (`8 unseen websites`)**: paired `r07` vs `r09` (bare & +Decisions API). Pass threshold: `find` recall reaches `100%` on both holdout and fresh.
  6. **External REAL v2 Modern React SPAs**:
     - Holdout (`2 unseen sites: staynb, opendining`, `View 1/5`) on `claude-opus-5.5` & `google/gemini-4-neon` (`r07` vs `r09 + Decisions + Skill v3`).
     - Sealed OOD `fresh` (`2 completely unseen sites: topwork, udriver`, `View 1/1`) on `claude-opus-5.5` & `google/gemini-4-neon` (`r07` vs `r09 + Decisions + Skill v3`).
