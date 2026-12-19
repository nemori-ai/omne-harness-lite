import { viewShapeText } from '../../src/worker/model-view-shape.ts'

/** The shape column of a model view row the test writes itself; a digest stands for a summary. */
export const shapeOf = (message: string): string =>
  viewShapeText(message.startsWith('{') ? JSON.parse(message) : null)
