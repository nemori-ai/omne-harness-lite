import type { ResourceLimits } from 'node:worker_threads'

/** The heap of a storage thread. Few of its objects outlive a request, so without a bound of its own each of up to `maxWorkers` threads fills the hundreds of megabytes a whole process is given before it collects. The old generation holds the largest answer (`maxReadResultBytes`) many times over. */
export const THREAD_HEAP: ResourceLimits = {
  maxYoungGenerationSizeMb: 24,
  maxOldGenerationSizeMb: 512,
}
