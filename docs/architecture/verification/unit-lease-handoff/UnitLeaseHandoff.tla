------------------------- MODULE UnitLeaseHandoff -------------------------
(***************************************************************************)
(* Client-side lease handoff between `Holds` (holds.ts), `unitStorage`     *)
(* (unit-storage.ts), and `Leases` (leases.ts) for one owner domain.       *)
(*                                                                         *)
(* Six rules under test:                                                   *)
(*   1. A client `open()` reply arriving after `released()` / `lost()`     *)
(*      must not restore a stale epoch into the client's `#epochs` cache.  *)
(*   2. A `holdDomain()` while `letGo` is running must wait for `letGo`    *)
(*      to finish rather than returning a fast-path `opened` that lets a   *)
(*      local commit execute after the service lease was released.         *)
(*   3. A `read()` arriving while `letGo` is releasing must never enter    *)
(*      `holdDomain()` and re-claim the unit ("A read claims nothing").    *)
(*   4. What another domain of the same connection does while `open()` is  *)
(*      in flight must not make the client forget the lease it got.        *)
(*   5. While its holders are asked whether the unit may go, the unit is   *)
(*      held as it was: a read of it is served, else no unit ever goes.    *)
(*   6. That holds also for a unit whose writer rested while it stayed:    *)
(*      the asking opens its domain, and does not wait for its own end.    *)
(*                                                                         *)
(* Negative flags (each must violate the invariant it guards):             *)
(*   NoOpenVersionFence  open() ignores version bump from release()        *)
(*   FastPathSkipsLetGo  holdDomain() returns opened before letting.going  *)
(*   ReadEntersLetGo     read() calls holdDomain() while letGo is running  *)
(*   SharedVersion       one version for every domain of the connection    *)
(*   AskingRefusesRead   read() is refused from the start of letGo on      *)
(*   AskingWaitsForGo    read() of a rested unit waits for letGo to finish *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS MaxOps, NoOpenVersionFence, FastPathSkipsLetGo, ReadEntersLetGo,
          SharedVersion, AskingRefusesRead, AskingWaitsForGo

VARIABLES
  serverHeld,         \* TRUE if server holds lease for this connection
  serverEpoch,        \* monotonic server lease epoch
  clientEpoch,        \* client cached epoch (0 = none)
  clientVer,          \* client per-domain version bumped by release/lost
  openInFlight,       \* TRUE if an open RPC is in flight
  openReqVer,         \* clientVer snapshot when open started
  openReplyEpoch,     \* 0 = unprocessed, >0 = server opened at this epoch
  closeInFlight,      \* TRUE if a close RPC is in flight
  localLocked,        \* local SQLite exclusive lock held
  letGoPhase,         \* "idle" | "asking" | "resting" | "releasing"
  askRead,            \* "none" | "served" | "refused": the read the asking rests on; refused is also one never answered
  commitPassedHold,   \* commit() obtained opened and is about to write locally
  commitNoLease,      \* violation: local commit executed without server lease
  readWaitingGo,      \* read() chained onto going.then(() => holdDomain)
  readClaimed,        \* violation: read() re-claimed the unit
  ops

vars == <<serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
          openReqVer, openReplyEpoch, closeInFlight, localLocked, letGoPhase, askRead,
          commitPassedHold, commitNoLease, readWaitingGo, readClaimed, ops>>

Init ==
  /\ serverHeld = FALSE /\ serverEpoch = 0 /\ clientEpoch = 0 /\ clientVer = 0
  /\ openInFlight = FALSE /\ openReqVer = 0 /\ openReplyEpoch = 0
  /\ closeInFlight = FALSE /\ localLocked = FALSE /\ letGoPhase = "idle"
  /\ askRead = "none"
  /\ commitPassedHold = FALSE /\ commitNoLease = FALSE
  /\ readWaitingGo = FALSE /\ readClaimed = FALSE /\ ops = 0

(* Client starts open() RPC (holds.ts:29-33); holdDomain() waits for letGo to finish first. *)
StartOpen ==
  /\ ops < MaxOps /\ ~openInFlight /\ ~closeInFlight /\ clientEpoch = 0 /\ letGoPhase = "idle"
  /\ openInFlight' = TRUE /\ openReqVer' = clientVer /\ openReplyEpoch' = 0
  /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, closeInFlight,
                 localLocked, letGoPhase, commitPassedHold, commitNoLease,
                 readWaitingGo, readClaimed>>

(* Server processes open() in FIFO order before any subsequent close(); its own holder gets the same epoch again. *)
ServerProcessOpen ==
  /\ openInFlight /\ openReplyEpoch = 0
  /\ serverHeld' = TRUE
  /\ serverEpoch' = IF serverHeld THEN serverEpoch ELSE serverEpoch + 1
  /\ openReplyEpoch' = serverEpoch'
  /\ UNCHANGED <<askRead, clientEpoch, clientVer, openInFlight, openReqVer, closeInFlight,
                 localLocked, letGoPhase, commitPassedHold, commitNoLease,
                 readWaitingGo, readClaimed, ops>>

(* Client calls service.release(): clears clientEpoch, bumps clientVer, sends close RPC. *)
StartRelease ==
  /\ ops < MaxOps /\ ~closeInFlight /\ ~commitPassedHold
  /\ (openInFlight \/ clientEpoch > 0)
  /\ clientEpoch' = 0 /\ clientVer' = clientVer + 1 /\ closeInFlight' = TRUE
  /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, openInFlight, openReqVer, openReplyEpoch,
                 localLocked, letGoPhase, commitPassedHold, commitNoLease,
                 readWaitingGo, readClaimed>>

(* Server processes close() after any earlier open() has been processed. *)
ServerProcessClose ==
  /\ closeInFlight /\ (~openInFlight \/ openReplyEpoch > 0)
  /\ serverHeld' = FALSE /\ closeInFlight' = FALSE
  /\ UNCHANGED <<askRead, serverEpoch, clientEpoch, clientVer, openInFlight, openReqVer,
                 openReplyEpoch, localLocked, letGoPhase, commitPassedHold,
                 commitNoLease, readWaitingGo, readClaimed, ops>>

(* Another domain of this connection is let go or stood on while this one is being opened. *)
OtherDomainMoves ==
  /\ ops < MaxOps /\ openInFlight
  /\ clientVer' = IF SharedVersion THEN clientVer + 1 ELSE clientVer
  /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, openInFlight, openReqVer,
                 openReplyEpoch, closeInFlight, localLocked, letGoPhase,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed>>

(* Client receives open() reply. *)
ClientReceiveOpen ==
  /\ openInFlight /\ openReplyEpoch > 0
  /\ openInFlight' = FALSE /\ openReplyEpoch' = 0
  /\ IF NoOpenVersionFence \/ openReqVer = clientVer
       THEN clientEpoch' = openReplyEpoch /\ localLocked' = TRUE
       ELSE UNCHANGED <<clientEpoch, localLocked>>
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientVer, openReqVer, closeInFlight,
                 letGoPhase, commitPassedHold, commitNoLease, readWaitingGo,
                 readClaimed, ops>>

(* The writer idles out and the unit stays, because somebody watches it: held, without its lock. The next use opens it. *)
WriterRests ==
  /\ ops < MaxOps /\ localLocked /\ clientEpoch > 0 /\ letGoPhase = "idle" /\ ~commitPassedHold
  /\ localLocked' = FALSE /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, letGoPhase,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed>>

Reopen ==
  /\ ~localLocked /\ clientEpoch > 0 /\ letGoPhase = "idle"
  /\ localLocked' = TRUE
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, letGoPhase,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed, ops>>

(* An idle writer, or the daemon that has more room elsewhere, starts letGo: only runs when no commit is active. *)
StartLetGo ==
  /\ ops < MaxOps /\ clientEpoch > 0 /\ serverHeld
  /\ ~openInFlight /\ ~closeInFlight /\ ~commitPassedHold /\ letGoPhase = "idle"
  /\ letGoPhase' = "asking" /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, localLocked,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed>>

(* The holders are asked whether the unit may go, and read the unit to say so. *)
AskReads ==
  /\ letGoPhase = "asking" /\ askRead = "none"
  /\ LET served == ~AskingRefusesRead /\ ~(AskingWaitsForGo /\ ~localLocked)
     IN /\ askRead' = IF served THEN "served" ELSE "refused"
        /\ localLocked' = (localLocked \/ served)
  /\ UNCHANGED <<serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, letGoPhase,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed, ops>>

AskDone ==
  /\ letGoPhase = "asking" /\ askRead # "none"
  /\ letGoPhase' = IF askRead = "served" THEN "resting" ELSE "idle"
  /\ askRead' = IF askRead = "served" THEN "none" ELSE askRead
  /\ UNCHANGED <<serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, localLocked,
                 commitPassedHold, commitNoLease, readWaitingGo, readClaimed, ops>>

LetGoRestDone ==
  /\ letGoPhase = "resting"
  /\ localLocked' = FALSE
  /\ letGoPhase' = IF clientEpoch > 0 THEN "releasing" ELSE "idle"
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, commitPassedHold,
                 commitNoLease, readWaitingGo, readClaimed, ops>>

LetGoReleaseDone ==
  /\ letGoPhase = "releasing"
  /\ serverHeld' = FALSE /\ clientEpoch' = 0 /\ clientVer' = clientVer + 1
  /\ letGoPhase' = "idle"
  /\ UNCHANGED <<askRead, serverEpoch, openInFlight, openReqVer, openReplyEpoch,
                 closeInFlight, localLocked, commitPassedHold, commitNoLease,
                 readWaitingGo, readClaimed, ops>>

(* commit() calls holdDomain() (unit-storage.ts:113-127, 172-175). *)
CommitHoldDomain ==
  /\ ops < MaxOps /\ ~commitPassedHold /\ localLocked /\ clientEpoch > 0
  /\ (FastPathSkipsLetGo \/ letGoPhase = "idle")
  /\ commitPassedHold' = TRUE /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, localLocked,
                 letGoPhase, commitNoLease, readWaitingGo, readClaimed>>

CommitLocalWrite ==
  /\ commitPassedHold
  /\ commitPassedHold' = FALSE
  /\ IF ~serverHeld THEN commitNoLease' = TRUE ELSE UNCHANGED commitNoLease
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, localLocked,
                 letGoPhase, readWaitingGo, readClaimed, ops>>

(* read() enters during releasing (unit-storage.ts:188-190). *)
ReadDuringLetGo ==
  /\ ops < MaxOps /\ ~readWaitingGo /\ letGoPhase = "releasing"
  /\ clientEpoch > 0 /\ ~localLocked
  /\ ReadEntersLetGo
  /\ readWaitingGo' = TRUE /\ ops' = ops + 1
  /\ UNCHANGED <<askRead, serverHeld, serverEpoch, clientEpoch, clientVer, openInFlight,
                 openReqVer, openReplyEpoch, closeInFlight, localLocked,
                 letGoPhase, commitPassedHold, commitNoLease, readClaimed>>

ReadResumesAndClaims ==
  /\ readWaitingGo /\ letGoPhase = "idle" /\ ~serverHeld
  /\ readWaitingGo' = FALSE /\ readClaimed' = TRUE
  /\ serverHeld' = TRUE /\ serverEpoch' = serverEpoch + 1
  /\ clientEpoch' = serverEpoch + 1 /\ localLocked' = TRUE
  /\ UNCHANGED <<askRead, clientVer, openInFlight, openReqVer, openReplyEpoch,
                 closeInFlight, letGoPhase, commitPassedHold, commitNoLease, ops>>

Next ==
  \/ StartOpen \/ ServerProcessOpen \/ StartRelease \/ ServerProcessClose
  \/ ClientReceiveOpen \/ OtherDomainMoves \/ WriterRests \/ Reopen \/ StartLetGo
  \/ AskReads \/ AskDone \/ LetGoRestDone \/ LetGoReleaseDone
  \/ CommitHoldDomain \/ CommitLocalWrite \/ ReadDuringLetGo \/ ReadResumesAndClaims

Spec == Init /\ [][Next]_vars

(* When no RPCs are in flight, client cached epoch matches server held lease. *)
ClientServerEpochAgree ==
  (~openInFlight /\ ~closeInFlight /\ letGoPhase = "idle") =>
    (clientEpoch = 0 <=> ~serverHeld)

(* A local commit never executes after the server lease has been released. *)
NoCommitWithoutLease == ~commitNoLease

(* A read never claims a unit whose lease was being released. *)
ReadNeverClaims == ~readClaimed

(* The unit answers those who are asked whether it may go. *)
AskingIsServed == askRead # "refused"
=============================================================================
