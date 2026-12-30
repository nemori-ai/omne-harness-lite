import { workerData } from 'node:worker_threads'
import { answerFrom } from '../answering.ts'
import { createMeaningStore, type MeaningOptions } from './store.ts'

// The thread of the search by meaning. It holds the model and the vectors; let go, it takes both with it.
answerFrom(createMeaningStore(workerData as MeaningOptions))
