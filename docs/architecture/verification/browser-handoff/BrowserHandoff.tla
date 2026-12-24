---------------------------- MODULE BrowserHandoff ----------------------------
(* One tab of an agent's browser: who may touch it, the lock a person puts on it, the hand-off card, the call that
   waits on the card, and an act of several steps that a lock can cut in the middle.

   The person watches. The tab becomes theirs when the agent hands it off (reason "card") or when they press "take
   over" (reason "own"); touching the picture does neither. They may lock the tab at any time. A locked tab is
   touched by nobody. Locking a tab the agent has is the breaker: the agent is also told at once. Locking a tab the
   person has keeps it from going back while they are away. Only the person takes a lock off.

   Rules under test:
     CheckEachStep    every command of the agent is checked where it is put on the wire, not once per act;
     AckAfterFlight   "stopped" is said only when no command sent before the lock is still on its way;
     TimerMindsLock   a hand-off is closed by time only while the tab is not locked;
     ReclaimMindsLock a tab held for a dead card is taken back on use only while it is not locked;
     GiveKeepsLock    giving a locked tab to the person does not take the lock off;
     CutStaysCut      an act that was cut off never goes on, not even once the tab is back;
     ReclaimOnUse, ReturnOnAnswer   as before. *)
EXTENDS Naturals, Sequences

CONSTANTS CheckEachStep, CutStaysCut, AckAfterFlight, TimerMindsLock, ReclaimMindsLock, GiveKeepsLock,
          ReclaimOnUse, ReturnOnAnswer, MaxWorks, MaxCrashes, MaxLocks

VARIABLES tab, holder, reason, locked, stopped,   \* stopped: the person was told that nothing of the agent lands any more
          doing, wire,                    \* steps left of the act in flight; its commands on their way to the page
          cut,                            \* the tab was taken or locked since that act began
          card, call, work, note,         \* note: the message of the breaker, none / pending / delivered
          works, crashes, locks,
          landedAfterStop, closedLocked, unlockedAlone, resumedHeld, blockedByDeadCard, wentOn

live == <<tab, holder, reason, locked, stopped, doing, wire, cut>>
durable == <<card, call, work, note>>
counts == <<works, crashes, locks>>
history == <<landedAfterStop, closedLocked, unlockedAlone, resumedHeld, blockedByDeadCard, wentOn>>
vars == <<live, durable, counts, history>>

Init == /\ tab = "open" /\ holder = "agent" /\ reason = "none" /\ locked = FALSE /\ stopped = FALSE
        /\ doing = 0 /\ wire = 0 /\ cut = FALSE
        /\ card = "none" /\ call = "idle" /\ work = "running" /\ note = "none"
        /\ works = 0 /\ crashes = 0 /\ locks = 0
        /\ landedAfterStop = FALSE /\ closedLocked = FALSE /\ unlockedAlone = FALSE
        /\ resumedHeld = FALSE /\ blockedByDeadCard = FALSE /\ wentOn = FALSE

CardLive == work = "running" /\ call = "waiting" /\ card \in {"pending", "back", "cannot"}
Dead == holder = "person" /\ reason = "card" /\ ~CardLive
Barred == holder = "person" \/ locked
MayReclaim == Dead /\ ReclaimOnUse /\ (ReclaimMindsLock => ~locked)

AgentBegins ==
  /\ work = "running" /\ call # "waiting" /\ tab = "open" /\ doing = 0
  /\ IF MayReclaim
       THEN /\ holder' = "agent" /\ reason' = "none" /\ locked' = FALSE /\ doing' = 2
            /\ unlockedAlone' = (unlockedAlone \/ locked)
            /\ stopped' = FALSE /\ UNCHANGED blockedByDeadCard
       ELSE IF Barred
              THEN /\ blockedByDeadCard' = (blockedByDeadCard \/ (Dead /\ ~locked))
                   /\ UNCHANGED <<holder, reason, locked, doing, stopped, unlockedAlone>>
              ELSE /\ doing' = 2 /\ stopped' = FALSE
                   /\ UNCHANGED <<holder, reason, locked, unlockedAlone, blockedByDeadCard>>
  /\ cut' = FALSE
  /\ UNCHANGED <<tab, wire, durable, counts, landedAfterStop, closedLocked, resumedHeld, wentOn>>

AgentSends == /\ doing > 0 /\ tab = "open" /\ wire < 2
              /\ (CheckEachStep => ~Barred /\ (CutStaysCut => ~cut))
              /\ doing' = doing - 1 /\ wire' = wire + 1
              /\ wentOn' = (wentOn \/ (cut /\ ~Barred))
              /\ UNCHANGED <<tab, holder, reason, locked, stopped, cut, durable, counts,
                             landedAfterStop, closedLocked, unlockedAlone, resumedHeld, blockedByDeadCard>>

ActCut == /\ doing > 0 /\ CheckEachStep /\ (Barred \/ (cut /\ CutStaysCut))
          /\ doing' = 0
          /\ UNCHANGED <<tab, holder, reason, locked, stopped, wire, cut, durable, counts, history>>

Lands == /\ wire > 0 /\ wire' = wire - 1
         /\ landedAfterStop' = (landedAfterStop \/ stopped)
         /\ UNCHANGED <<tab, holder, reason, locked, stopped, doing, cut, durable, counts,
                        closedLocked, unlockedAlone, resumedHeld, blockedByDeadCard, wentOn>>

(* The person locks the tab. On a tab the agent has, this is the breaker and a message is owed. *)
PersonLocks == /\ tab = "open" /\ ~locked /\ locks < MaxLocks
               /\ locked' = TRUE /\ locks' = locks + 1 /\ cut' = (doing > 0)
               /\ note' = IF holder = "agent" /\ work = "running" THEN "pending" ELSE note
               /\ UNCHANGED <<tab, holder, reason, stopped, doing, wire, card, call, work, works, crashes, history>>

SaysStopped == /\ Barred /\ ~stopped
               /\ (AckAfterFlight => wire = 0)
               /\ stopped' = TRUE
               /\ UNCHANGED <<tab, holder, reason, locked, doing, wire, cut, durable, counts, history>>

NoteArrives == /\ note = "pending" /\ work = "running" /\ note' = "delivered"
               /\ UNCHANGED <<live, card, call, work, counts, history>>

PersonUnlocks == /\ locked /\ locked' = FALSE /\ stopped' = FALSE
                 /\ UNCHANGED <<tab, holder, reason, doing, wire, cut, durable, counts, history>>

AgentHandsOff == /\ work = "running" /\ tab = "open" /\ card = "none" /\ call = "idle"
                 /\ doing = 0 /\ wire = 0
                 /\ card' = "pending" /\ call' = "waiting" /\ holder' = "person"
                 /\ reason' = IF holder = "person" /\ reason = "own" THEN "own" ELSE "card"
                 /\ locked' = (locked /\ GiveKeepsLock)
                 /\ unlockedAlone' = (unlockedAlone \/ (locked /\ ~GiveKeepsLock))
                 /\ UNCHANGED <<tab, stopped, doing, wire, cut, work, note, counts,
                                landedAfterStop, closedLocked, resumedHeld, blockedByDeadCard, wentOn>>

(* Giving back answers the card and takes the lock off; "I cannot" answers it and leaves the lock as it is. *)
PersonGivesBack == /\ card = "pending" /\ work = "running" /\ card' = "back" /\ locked' = FALSE /\ stopped' = FALSE
                   /\ UNCHANGED <<tab, holder, reason, doing, wire, cut, call, work, note, counts, history>>
PersonCannot == /\ card = "pending" /\ work = "running" /\ card' = "cannot"
                /\ UNCHANGED <<live, call, work, note, counts, history>>
PersonReleases == /\ tab = "open" /\ holder = "person" /\ ~CardLive
                  /\ holder' = "agent" /\ reason' = "none" /\ locked' = FALSE /\ stopped' = FALSE
                  /\ note' = IF reason = "own" /\ work = "running" THEN "pending" ELSE note
                  /\ UNCHANGED <<tab, doing, wire, cut, card, call, work, counts, history>>

(* "Take over": the act in flight is cut as by the breaker, and the agent is told. It takes the lock off as well. *)
PersonTakes == /\ tab = "open" /\ holder = "agent" /\ locks < MaxLocks /\ locks' = locks + 1
               /\ holder' = "person" /\ reason' = "own" /\ locked' = FALSE /\ stopped' = FALSE
               /\ cut' = (doing > 0)
               /\ note' = IF work = "running" THEN "pending" ELSE note
               /\ UNCHANGED <<tab, doing, wire, card, call, work, works, crashes, history>>

(* The person took the tab, walked away without locking it, and no call waits: it goes back and the agent is told. *)
OwnTimeIsUp == /\ tab = "open" /\ holder = "person" /\ reason = "own" /\ ~CardLive
               /\ (TimerMindsLock => ~locked)
               /\ holder' = "agent" /\ reason' = "none" /\ locked' = FALSE /\ stopped' = FALSE
               /\ note' = IF work = "running" THEN "pending" ELSE note
               /\ unlockedAlone' = (unlockedAlone \/ locked)
               /\ UNCHANGED <<tab, doing, wire, cut, card, call, work, counts,
                              landedAfterStop, closedLocked, resumedHeld, blockedByDeadCard, wentOn>>

(* Nobody touched the tab for the time the tenant set: the card is closed by the system, never answered. *)
TimeIsUp == /\ card = "pending" /\ call = "waiting" /\ work = "running"
            /\ (TimerMindsLock => ~locked)
            /\ card' = "void" /\ call' = "closed"
            /\ closedLocked' = (closedLocked \/ locked)
            /\ UNCHANGED <<live, work, note, counts, landedAfterStop, unlockedAlone, resumedHeld, blockedByDeadCard, wentOn>>

Consume == /\ card \in {"back", "cannot"} /\ call = "waiting" /\ tab = "open"
           /\ call' = "resumed"
           /\ holder' = IF ReturnOnAnswer THEN "agent" ELSE holder
           /\ reason' = IF ReturnOnAnswer THEN "none" ELSE reason
           /\ resumedHeld' = (resumedHeld \/ ~ReturnOnAnswer)
           /\ UNCHANGED <<tab, locked, stopped, doing, wire, cut, card, work, note, counts,
                          landedAfterStop, closedLocked, unlockedAlone, blockedByDeadCard, wentOn>>

Rearm == /\ work = "running" /\ call \in {"resumed", "closed"} /\ card' = "none" /\ call' = "idle"
         /\ UNCHANGED <<live, work, note, counts, history>>
WorkEnds == /\ work = "running" /\ work' = "ended" /\ note' = "none"
            /\ card' = IF card = "pending" THEN "void" ELSE card
            /\ call' = IF call = "waiting" THEN "ended" ELSE call
            /\ UNCHANGED <<live, counts, history>>
NextWork == /\ work = "ended" /\ works < MaxWorks /\ works' = works + 1
            /\ work' = "running" /\ card' = "none" /\ call' = "idle"
            /\ UNCHANGED <<live, note, crashes, locks, history>>
Crash == /\ tab = "open" /\ crashes < MaxCrashes /\ crashes' = crashes + 1
         /\ tab' = "gone" /\ holder' = "agent" /\ reason' = "none" /\ locked' = FALSE /\ stopped' = FALSE /\ doing' = 0 /\ wire' = 0
         /\ cut' = FALSE
         /\ UNCHANGED <<durable, works, locks, history>>
Reconcile == /\ tab = "gone" /\ call = "waiting" /\ card \in {"back", "cannot"} /\ call' = "ended"
             /\ UNCHANGED <<live, card, work, note, counts, history>>
Reopen == /\ tab = "gone" /\ work = "running" /\ call # "waiting" /\ tab' = "open"
          /\ UNCHANGED <<holder, reason, locked, stopped, doing, wire, cut, durable, counts, history>>

Next == \/ AgentBegins \/ AgentSends \/ ActCut \/ Lands \/ PersonLocks \/ SaysStopped \/ NoteArrives
        \/ PersonUnlocks \/ AgentHandsOff \/ PersonGivesBack \/ PersonCannot \/ PersonReleases \/ PersonTakes
        \/ TimeIsUp \/ OwnTimeIsUp
        \/ Consume \/ Rearm \/ WorkEnds \/ NextWork \/ Crash \/ Reconcile \/ Reopen

Fair == /\ WF_vars(Consume) /\ WF_vars(Reconcile) /\ WF_vars(Lands) /\ WF_vars(SaysStopped) /\ WF_vars(NoteArrives)
Spec == Init /\ [][Next]_vars /\ Fair

NothingAfterStop == ~landedAfterStop
LockOutlastsTime == ~closedLocked
OnlyPersonUnlocks == ~unlockedAlone
NotBlockedByDeadCard == ~blockedByDeadCard
ReturnedBeforeResume == ~resumedHeld
CutOffForGood == ~wentOn
Answered == (card \in {"back", "cannot"} /\ call = "waiting") ~> (call # "waiting")
Stops == Barred ~> (stopped \/ ~Barred)
Told == (note = "pending") ~> (note # "pending")
=============================================================================
