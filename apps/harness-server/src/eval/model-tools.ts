import { modelToolsRowWith } from '../rows/model-tools/index.ts'

/** The strong model an agent asks through Models chat works at this effort; the release leaves it to the model's own default. */
export const EVAL_CHAT_EFFORT = 'high'

export const evalModelToolsRow = modelToolsRowWith({ chatEffort: EVAL_CHAT_EFFORT })
