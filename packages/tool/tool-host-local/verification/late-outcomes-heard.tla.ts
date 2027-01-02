import {
  archived,
  askerGivesWay,
  askerIsStopped,
  entryReads,
  entryWrites,
  farewellReads,
  farewellWrites,
  isHeard,
  leaverIsUnsure,
  leaverReads,
  leaverWrites,
  restarted,
  runEnds,
  saverReads,
  saverSaves,
  saverTells,
  saverTellsUnheard,
  targetEnds,
  wakes,
  worldOf,
  type World,
} from './late-outcomes-world.ts'

let world: World = worldOf('none', 1, 1)

export const doEntryReads = () => {
  world = entryReads(world)
}
export const doEntryWrites = () => {
  world = entryWrites(world)
}
export const doLeaverIsUnsure = () => {
  world = leaverIsUnsure(world)
}
export const doTargetEnds = (how: 'answered' | 'stopped') => {
  world = targetEnds(world, how)
}
export const doAskerGivesWay = () => {
  world = askerGivesWay(world)
}
export const doAskerIsStopped = () => {
  world = askerIsStopped(world)
}
export const doSaverTellsUnheard = () => {
  world = saverTellsUnheard(world)
}
export const doRestarted = () => {
  world = restarted(world)
}
export const doArchived = () => {
  world = archived(world)
}

/**
 * What the system does on its own. Each step can be taken only so often, so it is enough that some step is taken
 * as long as one can be.
 * @fair
 */
export const doGoesOn = (
  step:
    | 'leaverReads'
    | 'leaverWrites'
    | 'farewellReads'
    | 'farewellWrites'
    | 'saverReads'
    | 'saverTells'
    | 'saverSaves'
    | 'runEnds'
    | 'wakes',
) => {
  if (step === 'leaverReads') world = leaverReads(world)
  if (step === 'leaverWrites') world = leaverWrites(world)
  if (step === 'farewellReads') world = farewellReads(world)
  if (step === 'farewellWrites') world = farewellWrites(world)
  if (step === 'saverReads') world = saverReads(world)
  if (step === 'saverTells') world = saverTells(world)
  if (step === 'saverSaves') world = saverSaves(world)
  if (step === 'runEnds') world = runEnds(world)
  if (step === 'wakes') world = wakes(world)
}

const _isHeardOf = () => isHeard(world)

/**
 * Whatever breaks in between, the outcome is brought back, or is in the thread and a Run was opened where one is due.
 * @leadsTo _isHeardOf
 */
export const isEnded = () => world.target !== 'open'
