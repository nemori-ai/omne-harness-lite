import {
  agentReads,
  archived,
  askerIsStopped,
  bringsBack,
  changedSession,
  entryReads,
  entryWrites,
  farewellReads,
  farewellWrites,
  isAtRest,
  isClosedAfterwards,
  isDenialTrue,
  isThere,
  leaverIsUnsure,
  leaverReads,
  leaverWrites,
  personWrites,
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
export const doTargetEnds = (how: 'answered' | 'on-its-own' | 'stopped') => {
  world = targetEnds(world, how)
}
export const doBringsBack = () => {
  world = bringsBack(world)
}
export const doLeaverReads = () => {
  world = leaverReads(world)
}
export const doLeaverWrites = () => {
  world = leaverWrites(world)
}
export const doAskerIsStopped = () => {
  world = askerIsStopped(world)
}
export const doFarewellReads = () => {
  world = farewellReads(world)
}
export const doFarewellWrites = () => {
  world = farewellWrites(world)
}
export const doSaverReads = () => {
  world = saverReads(world)
}
export const doSaverTells = () => {
  world = saverTells(world)
}
export const doSaverTellsUnheard = () => {
  world = saverTellsUnheard(world)
}
export const doSaverSaves = () => {
  world = saverSaves(world)
}
export const doRestarted = () => {
  world = restarted(world)
}
export const doRunEnds = () => {
  world = runEnds(world)
}
export const doWakes = () => {
  world = wakes(world)
}
export const doPersonWrites = () => {
  world = personWrites(world)
}
export const doAgentReads = () => {
  world = agentReads(world)
}
export const doChangedSession = () => {
  world = changedSession(world)
}
export const doArchived = () => {
  world = archived(world)
}

export const invOneWayOnly = () => !(world.broughtBack && world.inputs.length > 0)
export const invToldOnce = () => world.inputs.length <= 1
export const invNotWokenOnceRead = () => !world.wokenAfterRead
export const invStoppedWakesNobody = () => !world.wokenByStopped
export const invNobodyMissedAtRest = () => !isAtRest(world) || isThere(world)
export const invDeniedNeverRuns = () => isDenialTrue(world)
export const invNothingBeginsAfterwards = () => isClosedAfterwards(world)
