import type { Baseline, LiveCell, MatrixRow } from './cells.ts'
import { fitsBudget, judge, type Measured, type Turn } from './measure.ts'

/**
 * Runs the cells one after another within the budget. A cell whose own cost the upstream did not report is
 * charged the dearest cell so far: what it spent is not known, so the budget takes the worst it has seen rather
 * than stop the run. That cell is red either way, and a run with one is no baseline; the cells after it are
 * still measured, so one bad answer costs the run its own money and not everyone else's.
 */
export async function executeCells(
  cells: readonly LiveCell[],
  baseline: Baseline,
  budgetUsd: number,
  run: (cell: LiveCell) => Promise<Readonly<{ measured: Measured; turns: readonly Turn[] }>>,
  save: (rows: readonly MatrixRow[]) => void,
): Promise<readonly MatrixRow[]> {
  const rows: MatrixRow[] = []
  let spent = 0
  let dearest = 0
  for (const cell of cells) {
    if (!fitsBudget(spent, dearest, budgetUsd)) {
      rows.push({ cell: cell.id, state: 'not-run', reasons: ['budget'], measured: null })
    } else {
      try {
        const { measured, turns } = await run(cell)
        const known = measured.costUsd !== null && measured.unanswered === 0
        if (measured.costUsd !== null) dearest = Math.max(dearest, measured.costUsd)
        spent += known ? (measured.costUsd ?? 0) : dearest
        const reasons = judge(measured, baseline.cells[cell.id], cell.kind)
        rows.push({
          cell: cell.id,
          state: reasons.length === 0 ? 'green' : 'red',
          reasons,
          measured,
          turns,
        })
      } catch (error) {
        spent += dearest
        rows.push({ cell: cell.id, state: 'error', reasons: [String(error)], measured: null })
      }
    }
    save([...rows])
  }
  return rows
}
