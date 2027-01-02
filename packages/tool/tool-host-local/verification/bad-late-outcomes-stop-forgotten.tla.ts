import {
  agentReads,
  archived,
  askerGivesWay,
  askerIsAtItsLimit,
  bringsBack,
  changedSession,
  entryReads,
  entryWrites,
  farewellReads,
  farewellWrites,
  leaverReads,
  leaverWrites,
  personWrites,
  runEnds,
  saverReads,
  saverSaves,
  saverTells,
  targetEnds,
  wakes,
  worldOf,
  type TargetEnd,
  type World,
} from './late-outcomes-world.ts'

let world: World = worldOf('forgets-the-stop-before-the-limit', 0, 0)

export const doEntryReads = () => {
  world = entryReads(world)
}
export const doEntryWrites = () => {
  world = entryWrites(world)
}
export const doTargetEnds = (how: TargetEnd) => {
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
export const doAskerIsAtItsLimit = (isStopped: boolean) => {
  world = askerIsAtItsLimit(world, isStopped)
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

export const invNegativeControlDetectsAStopForgottenAtTheLimit = () => !world.wokenByStopped
