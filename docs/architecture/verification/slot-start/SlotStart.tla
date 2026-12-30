---------------------------- MODULE SlotStart ----------------------------
(* The worker slots of one daemon when they start as they are needed, and the session units they keep. A slot is cold
   (not started since the daemon came up), starting, up, or down (it fell and starts again). The first slot is up from
   the start. The ledger keeps the slot that holds a unit; it outlives the daemon. A unit is made on some running slot,
   and stays held after its work ended until it idles out: a unit at rest is held and has no work.

   A call for a unit waits at the door. The rules under test:
     - StartNamed: a call for a unit held by a cold slot starts that slot;
     - SpawnOnLoad: when every running slot is full, the door starts a cold slot and the call waits for it;
     - CountWork: a slot is full by the units at work on it, not by the units it holds;
     - MoveRest: a call for a unit at rest on a full slot has the unit moved to a slot with room;
     - AskFirst: the holder is asked to let the unit go, and keeps one that has work;
     - Gate: while a unit is moved, every other call for it waits;
     - Freeze: a session that another session has made is not driven where it was made until it was placed.

   A unit whose slot fell or whose daemon restarted waits for that slot, and its next call is served there, full or not:
   what it had under way is in the slot's own domains.

   A session made by another session (MakeFor) is written on the slot of its maker and waits to be placed like a unit
   nobody holds: to the slot that runs least, started first when all are full. It leaves its maker only for a slot that
   is up. When its maker falls first it is a unit of that slot like any other.

   Properties: a waiting call is served in the end (Served); no unit is put to work on a full slot while another has
   room or can be started (NotCrowded); a slot is started for load only when every running slot is full of units at work
   (NoIdleSpawn); a unit with work is never let go of (NothingCut); no call is served past the move of its unit
   (OneHolder). Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Slots, First, Units, Busy,
          StartNamed, SpawnOnLoad, CountWork, MoveRest, AskFirst, Gate, Freeze,
          MaxFalls, MaxReboots

ASSUME /\ First \in Slots /\ 0 \notin Slots /\ Busy \in Nat \ {0}
       /\ \A rule \in {StartNamed, SpawnOnLoad, CountWork, MoveRest, AskFirst, Gate, Freeze} : rule \in BOOLEAN

VARIABLES status,   \* cold, starting, up or down
          holder,   \* the slot the ledger keeps the unit at, or 0
          work,     \* the unit has work under way
          waiting,  \* a call for the unit waits at the door
          wants,    \* the starting slot this call waits for, or 0
          moving,   \* the slot the unit is being moved to, or 0
          homing,   \* the unit's slot fell or its daemon restarted since it was last served
          fresh,    \* made by another session and not placed yet
          falls, reboots,
          crowded, idleSpawn, cut, slipped  \* what must never have happened

counts == <<falls, reboots>>
bads == <<crowded, idleSpawn, cut, slipped>>
vars == <<status, holder, work, waiting, wants, moving, homing, fresh, counts, bads>>

Up == {s \in Slots : status[s] = "up"}
Cold == {s \in Slots : status[s] = "cold"}
Starting == {s \in Slots : status[s] = "starting"}
HolderUp(u) == holder[u] # 0 /\ status[IF holder[u] = 0 THEN First ELSE holder[u]] = "up"

Counted(s) == {u \in Units : holder[u] = s /\ (work[u] \/ ~CountWork)}
AtWork(s) == {u \in Units : holder[u] = s /\ work[u]}
Moved(s) == {u \in Units : moving[u] = s}
Load(s) == Cardinality(Counted(s) \cup Moved(s))
Full(s) == Load(s) >= Busy
Roomy == {s \in Up : ~Full(s)}
Least(among) == {s \in among : \A o \in among : Load(s) <= Load(o)}
(* A starting slot has room for as many calls as fill it. *)
Joinable == {s \in Starting : Cardinality({u \in Units : wants[u] = s}) < Busy}
Startable == IF SpawnOnLoad THEN Cold ELSE {}
CouldStart == Joinable \cup Cold

Init == /\ status = [s \in Slots |-> IF s = First THEN "up" ELSE "cold"]
        /\ holder = [u \in Units |-> 0] /\ work = [u \in Units |-> FALSE]
        /\ waiting = [u \in Units |-> FALSE] /\ wants = [u \in Units |-> 0]
        /\ moving = [u \in Units |-> 0] /\ homing = [u \in Units |-> FALSE]
        /\ fresh = [u \in Units |-> FALSE]
        /\ falls = 0 /\ reboots = 0
        /\ crowded = FALSE /\ idleSpawn = FALSE /\ cut = FALSE /\ slipped = FALSE

(* The call that makes a session names no unit: any running slot takes it. *)
Make(u) == /\ holder[u] = 0 /\ ~waiting[u]
           /\ \E s \in Up : holder' = [holder EXCEPT ![u] = s]
           /\ UNCHANGED <<status, work, waiting, wants, moving, homing, fresh, counts, bads>>

(* A session makes one: written on the slot of its maker, its first input waiting. *)
MakeFor(u) == /\ holder[u] = 0 /\ ~waiting[u]
              /\ \E s \in Up : holder' = [holder EXCEPT ![u] = s]
              /\ fresh' = [fresh EXCEPT ![u] = TRUE] /\ waiting' = [waiting EXCEPT ![u] = TRUE]
              /\ UNCHANGED <<status, work, wants, moving, homing, counts, bads>>

Ask(u) == /\ ~waiting[u] /\ ~work[u] /\ waiting' = [waiting EXCEPT ![u] = TRUE]
          /\ UNCHANGED <<status, holder, work, wants, moving, homing, fresh, counts, bads>>

Put(u, s) == /\ holder' = [holder EXCEPT ![u] = s] /\ work' = [work EXCEPT ![u] = TRUE]
             /\ waiting' = [waiting EXCEPT ![u] = FALSE] /\ wants' = [wants EXCEPT ![u] = 0]
             /\ moving' = [moving EXCEPT ![u] = 0] /\ homing' = [homing EXCEPT ![u] = FALSE]
             /\ fresh' = [fresh EXCEPT ![u] = FALSE]

(* The call waits for a slot that comes up: one that is starting and not booked out, else a cold one started for it. *)
AwaitSlot(u) ==
  /\ IF Joinable # {}
     THEN /\ \E s \in Joinable : wants' = [wants EXCEPT ![u] = s]
          /\ UNCHANGED <<status, idleSpawn>>
     ELSE \E s \in Startable : /\ wants' = [wants EXCEPT ![u] = s]
                               /\ status' = [status EXCEPT ![s] = "starting"]
                               /\ idleSpawn' = (idleSpawn \/ \E o \in Up : Cardinality(AtWork(o) \cup Moved(o)) < Busy)
  /\ UNCHANGED <<holder, work, waiting, moving, homing, fresh, counts, crowded, cut, slipped>>

Choosing(u) == /\ waiting[u] /\ moving[u] = 0
               /\ ~(wants[u] # 0 /\ status[IF wants[u] = 0 THEN First ELSE wants[u]] = "starting")

RouteHeld(u) ==
  /\ Choosing(u) /\ HolderUp(u) /\ ~fresh[u]
  /\ LET at == holder[u]
         rests == Full(at) /\ ~work[u] /\ ~homing[u]
     IN IF ~MoveRest \/ ~rests \/ (Roomy = {} /\ Joinable = {} /\ Startable = {})
        THEN /\ Put(u, at)
             /\ crowded' = (crowded \/ (rests /\ (Roomy # {} \/ CouldStart # {})))
             /\ UNCHANGED <<status, counts, idleSpawn, cut, slipped>>
        ELSE IF Roomy # {}
        THEN /\ \E s \in Least(Roomy) : moving' = [moving EXCEPT ![u] = s]
             /\ UNCHANGED <<status, holder, work, waiting, wants, homing, fresh, counts, bads>>
        ELSE AwaitSlot(u)

RouteCold(u) ==
  /\ StartNamed /\ waiting[u] /\ holder[u] # 0 /\ holder[u] \in Cold
  /\ status' = [status EXCEPT ![holder[u]] = "starting"]
  /\ UNCHANGED <<holder, work, waiting, wants, moving, homing, fresh, counts, bads>>

RouteFree(u) ==
  /\ Choosing(u) /\ holder[u] = 0
  /\ IF Roomy # {}
     THEN /\ \E s \in Least(Roomy) : Put(u, s)
          /\ UNCHANGED <<status, counts, bads>>
     ELSE IF Joinable # {} \/ Startable # {}
     THEN AwaitSlot(u)
     ELSE /\ SpawnOnLoad => Starting = {}
          /\ Up # {}
          /\ \E s \in Least(Up) : Put(u, s)
          /\ crowded' = (crowded \/ CouldStart # {})
          /\ UNCHANGED <<status, counts, idleSpawn, cut, slipped>>

(* A session that was made is placed as a unit nobody holds is; its maker keeps it until the slot it goes to is up. *)
PlaceMade(u) ==
  /\ Choosing(u) /\ HolderUp(u) /\ fresh[u]
  /\ LET goes(among) == \E s \in Least(among) :
           IF s = holder[u]
           THEN Put(u, s) /\ UNCHANGED <<status, counts>>
           ELSE /\ moving' = [moving EXCEPT ![u] = s]
                /\ UNCHANGED <<status, holder, work, waiting, wants, homing, fresh, counts>>
     IN IF Roomy # {}
        THEN goes(Roomy) /\ UNCHANGED bads
        ELSE IF Joinable # {} \/ Startable # {}
        THEN AwaitSlot(u)
        ELSE /\ SpawnOnLoad => Starting = {}
             /\ goes(Up)
             /\ crowded' = (crowded \/ CouldStart # {})
             /\ UNCHANGED <<idleSpawn, cut, slipped>>

(* The holder that is asked lets go of a unit at rest, and keeps one that has work: the call is served there. *)
Gone(u) == /\ moving[u] # 0 /\ HolderUp(u) /\ (AskFirst => ~work[u])
           /\ holder' = [holder EXCEPT ![u] = 0] /\ cut' = (cut \/ work[u])
           /\ UNCHANGED <<status, work, waiting, wants, moving, homing, fresh, counts, crowded, idleSpawn, slipped>>
Stays(u) == /\ moving[u] # 0 /\ HolderUp(u) /\ work[u]
            /\ Put(u, holder[u]) /\ UNCHANGED <<status, counts, bads>>

(* The unit that was let go is taken by the slot it goes to, or is free when that slot fell meanwhile. *)
Lands(u) == /\ moving[u] # 0 /\ holder[u] = 0
            /\ IF moving[u] \in Up
               THEN Put(u, moving[u])
               ELSE /\ moving' = [moving EXCEPT ![u] = 0]
                    /\ UNCHANGED <<holder, work, waiting, wants, homing, fresh>>
            /\ UNCHANGED <<status, counts, bads>>

(* Without the gate a second call for the unit is placed at once, somewhere else than where the unit goes. *)
Slip(u) == /\ ~Gate /\ moving[u] # 0 /\ holder[u] = 0
           /\ \E s \in Up \ {moving[u]} : holder' = [holder EXCEPT ![u] = s]
           /\ work' = [work EXCEPT ![u] = TRUE] /\ slipped' = TRUE
           /\ UNCHANGED <<status, waiting, wants, moving, homing, fresh, counts, crowded, idleSpawn, cut>>

(* Work begins where the unit is held without a call at the door: a timer, a task that came back. *)
Wake(u) == /\ HolderUp(u) /\ ~work[u] /\ (Freeze => ~fresh[u]) /\ work' = [work EXCEPT ![u] = TRUE]
           /\ crowded' = (crowded \/ (fresh[u] /\ Full(holder[u]) /\ (Roomy # {} \/ CouldStart # {})))
           /\ UNCHANGED <<status, holder, waiting, wants, moving, homing, fresh, counts, idleSpawn, cut, slipped>>
Finish(u) == /\ HolderUp(u) /\ work[u] /\ work' = [work EXCEPT ![u] = FALSE]
             /\ UNCHANGED <<status, holder, waiting, wants, moving, homing, fresh, counts, bads>>
IdleOut(u) == /\ HolderUp(u) /\ ~work[u] /\ moving[u] = 0 /\ holder' = [holder EXCEPT ![u] = 0]
              /\ UNCHANGED <<status, work, waiting, wants, moving, homing, fresh, counts, bads>>

ComesUp(s) == /\ status[s] = "starting" /\ status' = [status EXCEPT ![s] = "up"]
              /\ UNCHANGED <<holder, work, waiting, wants, moving, homing, fresh, counts, bads>>
Fall(s) == /\ status[s] = "up" /\ falls < MaxFalls /\ falls' = falls + 1
           /\ status' = [status EXCEPT ![s] = "down"]
           /\ moving' = [u \in Units |-> IF holder[u] = s THEN 0 ELSE moving[u]]
           /\ homing' = [u \in Units |-> homing[u] \/ holder[u] = s]
           /\ fresh' = [u \in Units |-> fresh[u] /\ holder[u] # s]
           /\ UNCHANGED <<holder, work, waiting, wants, reboots, bads>>
Restart(s) == /\ status[s] = "down" /\ status' = [status EXCEPT ![s] = "starting"]
              /\ UNCHANGED <<holder, work, waiting, wants, moving, homing, fresh, counts, bads>>

(* The daemon starts again: the ledger is kept, every slot but the first is cold. *)
Reboot == /\ reboots < MaxReboots /\ reboots' = reboots + 1
          /\ status' = [s \in Slots |-> IF s = First THEN "up" ELSE "cold"]
          /\ wants' = [u \in Units |-> 0] /\ moving' = [u \in Units |-> 0]
          /\ homing' = [u \in Units |-> homing[u] \/ holder[u] # 0]
          /\ fresh' = [u \in Units |-> FALSE]
          /\ UNCHANGED <<holder, work, waiting, falls, bads>>

Next == \/ \E u \in Units : \/ Make(u) \/ MakeFor(u) \/ PlaceMade(u) \/ Ask(u) \/ RouteHeld(u) \/ RouteCold(u) \/ RouteFree(u)
                            \/ Gone(u) \/ Stays(u) \/ Lands(u) \/ Slip(u)
                            \/ Wake(u) \/ Finish(u) \/ IdleOut(u)
        \/ \E s \in Slots : ComesUp(s) \/ Fall(s) \/ Restart(s)
        \/ Reboot

(* A slot that is full empties again and again: a call must take the chance in the end, not only when it stays open. *)
Fairness == /\ \A u \in Units : /\ SF_vars(RouteHeld(u)) /\ SF_vars(RouteFree(u)) /\ SF_vars(PlaceMade(u)) /\ WF_vars(RouteCold(u))
                                /\ WF_vars(Gone(u) \/ Stays(u)) /\ WF_vars(Lands(u)) /\ WF_vars(Finish(u))
            /\ \A s \in Slots : WF_vars(ComesUp(s)) /\ WF_vars(Restart(s))

Spec == Init /\ [][Next]_vars /\ Fairness

Served == \A u \in Units : waiting[u] ~> ~waiting[u]
NotCrowded == ~crowded
NoIdleSpawn == ~idleSpawn
NothingCut == ~cut
OneHolder == ~slipped

Alike == Permutations(Units)
=============================================================================
