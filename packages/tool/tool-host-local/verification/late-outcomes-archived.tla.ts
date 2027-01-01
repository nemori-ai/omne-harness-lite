import {
  agentReads,
  archived,
  askerGivesWay,
  askerIsStopped,
  bringsBack,
  dismissed,
  entryReads,
  entryWrites,
  farewellReads,
  farewellWrites,
  isAtRest,
  isClosedAfterwards,
  isDenialTrue,
  isThere,
  leaverReads,
  leaverWrites,
  runEnds,
  saverReads,
  saverSaves,
  saverTells,
  targetEnds,
  wakes,
  worldOf,
  unarchived,
  type World,
} from './late-outcomes-world.ts'

let world: World = worldOf('none', 0, 0)

export const doEntryReads = () => {
  world = entryReads(world)
}
export const doEntryWrites = () => {
  world = entryWrites(world)
}
export const doDismissed = () => {
  world = dismissed(world)
}
export const doUnarchived = () => {
  world = unarchived(world)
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
export const doAskerGivesWay = () => {
  world = askerGivesWay(world)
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
export const doSaverSaves = () => {
  world = saverSaves(world)
}
export const doRunEnds = () => {
  world = runEnds(world)
}
export const doWakes = () => {
  world = wakes(world)
}
export const doAgentReads = () => {
  world = agentReads(world)
}
export const doArchived = () => {
  world = archived(world)
}

export const invOneWayOnly = () => !(world.broughtBack && world.inputs.length > 0)
export const invToldOnce = () => world.inputs.length <= 1
export const invNotWokenOnceRead = () => !world.wokenAfterRead
export const invOnlyStoppedIsQuiet = () => !world.quietThoughNotStopped
export const invStoppedWakesNobody = () => !world.wokenByStopped
export const invNobodyMissedAtRest = () => !isAtRest(world) || isThere(world)
export const invDeniedNeverRuns = () => isDenialTrue(world)
export const invNothingBeginsAfterwards = () => isClosedAfterwards(world)
export const invDismissedStaysSaved = () => !world.toldOnceDismissed
