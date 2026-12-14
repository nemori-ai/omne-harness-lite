---------------------------- MODULE SlotStart ----------------------------
(* The worker slots of one daemon when they start as they are needed. A slot is cold (not started since the daemon
   came up), starting, up, or down (it fell and starts again). The first slot is up from the start. The ledger keeps
   the slot a session unit is at home in while the unit has work there; the ledger outlives the daemon.

   A call for a unit waits at the door. The door sends a unit with a home to that slot, and a free unit to a running
   slot with room. The rules under test:
     - StartNamed: a call for a unit at home in a cold slot starts that slot;
     - SpawnOnLoad: when every running slot has Busy units at home and a slot is cold, the door starts a cold slot
       and the call waits for it, instead of crowding a running slot;
     - ReleaseIdle: a unit whose work ended has no home any more, so its next call is placed by the load of that
       moment.

   Properties: a waiting call is served in the end (Served); a free unit is not put on a slot that already has Busy
   units while another slot could still be started (NotCrowded); a slot is started for load only when every running
   slot has Busy units with work (NoIdleSpawn); a unit with a home has work (HomedHasWork). Every bad-*.cfg drops one
   rule and must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Slots, First, Units, Busy, StartNamed, SpawnOnLoad, ReleaseIdle, MaxFalls, MaxReboots

ASSUME /\ First \in Slots /\ 0 \notin Slots /\ Busy \in Nat \ {0}
       /\ StartNamed \in BOOLEAN /\ SpawnOnLoad \in BOOLEAN /\ ReleaseIdle \in BOOLEAN

VARIABLES status,   \* cold, starting, up or down
          home,     \* the slot the ledger keeps the unit at, or 0
          work,     \* the unit has work under way
          waiting,  \* a call for the unit waits at the door
          hint,     \* the slot the door started for this call, or 0
          falls, reboots,
          crowded, idleSpawn  \* what must never have happened

vars == <<status, home, work, waiting, hint, falls, reboots, crowded, idleSpawn>>

Running == {s \in Slots : status[s] = "up"}
Cold == {s \in Slots : status[s] = "cold"}
Coming == {s \in Slots : status[s] \in {"cold", "starting"}}
Load(s) == Cardinality({u \in Units : home[u] = s})
Working(s) == Cardinality({u \in Units : home[u] = s /\ work[u]})
Roomy == {s \in Running : Load(s) < Busy}
Least(among) == {s \in among : \A o \in among : Load(s) <= Load(o)}

Init == /\ status = [s \in Slots |-> IF s = First THEN "up" ELSE "cold"]
        /\ home = [u \in Units |-> 0] /\ work = [u \in Units |-> FALSE]
        /\ waiting = [u \in Units |-> FALSE] /\ hint = [u \in Units |-> 0]
        /\ falls = 0 /\ reboots = 0 /\ crowded = FALSE /\ idleSpawn = FALSE

AtWork(u) == work[u] /\ home[u] # 0 /\ status[IF home[u] = 0 THEN First ELSE home[u]] = "up"

Ask(u) == /\ ~waiting[u] /\ ~AtWork(u)
          /\ waiting' = [waiting EXCEPT ![u] = TRUE]
          /\ UNCHANGED <<status, home, work, hint, falls, reboots, crowded, idleSpawn>>

Put(u, s) == /\ home' = [home EXCEPT ![u] = s] /\ work' = [work EXCEPT ![u] = TRUE]
             /\ waiting' = [waiting EXCEPT ![u] = FALSE] /\ hint' = [hint EXCEPT ![u] = 0]

(* The unit has a home: the call goes there, and a cold home is started. *)
RouteHome(u) ==
  /\ waiting[u] /\ home[u] # 0
  /\ \/ /\ status[home[u]] = "up" /\ Put(u, home[u])
        /\ UNCHANGED <<status, falls, reboots, crowded, idleSpawn>>
     \/ /\ status[home[u]] = "cold" /\ StartNamed
        /\ status' = [status EXCEPT ![home[u]] = "starting"]
        /\ UNCHANGED <<home, work, waiting, hint, falls, reboots, crowded, idleSpawn>>

(* The unit is free: a running slot with room, or a slot started for it, or the least loaded when none can start. *)
RouteFree(u) ==
  /\ waiting[u] /\ home[u] = 0
  /\ IF hint[u] # 0 /\ status[hint[u]] = "starting"
     THEN FALSE
     ELSE IF Roomy # {}
     THEN /\ \E s \in Least(Roomy) : Put(u, s)
          /\ UNCHANGED <<status, falls, reboots, crowded, idleSpawn>>
     ELSE IF SpawnOnLoad /\ Cold # {}
     THEN /\ \E c \in Cold : /\ status' = [status EXCEPT ![c] = "starting"]
                             /\ hint' = [hint EXCEPT ![u] = c]
          /\ idleSpawn' = (idleSpawn \/ \E s \in Running : Working(s) < Busy)
          /\ UNCHANGED <<home, work, waiting, falls, reboots, crowded>>
     ELSE IF SpawnOnLoad /\ Coming # {}
     THEN FALSE
     ELSE /\ Running # {}
          /\ \E s \in Least(Running) : Put(u, s)
          /\ crowded' = (crowded \/ Coming # {})
          /\ UNCHANGED <<status, falls, reboots, idleSpawn>>

Up(s) == /\ status[s] = "starting" /\ status' = [status EXCEPT ![s] = "up"]
         /\ UNCHANGED <<home, work, waiting, hint, falls, reboots, crowded, idleSpawn>>

Fall(s) == /\ status[s] = "up" /\ falls < MaxFalls /\ falls' = falls + 1
           /\ status' = [status EXCEPT ![s] = "down"]
           /\ UNCHANGED <<home, work, waiting, hint, reboots, crowded, idleSpawn>>

Restart(s) == /\ status[s] = "down" /\ status' = [status EXCEPT ![s] = "starting"]
              /\ UNCHANGED <<home, work, waiting, hint, falls, reboots, crowded, idleSpawn>>

(* The daemon starts again: the ledger keeps the homes, every slot but the first is cold. *)
Reboot == /\ reboots < MaxReboots /\ reboots' = reboots + 1
          /\ status' = [s \in Slots |-> IF s = First THEN "up" ELSE "cold"]
          /\ hint' = [u \in Units |-> 0]
          /\ UNCHANGED <<home, work, waiting, falls, crowded, idleSpawn>>

Finish(u) == /\ AtWork(u) /\ ~waiting[u]
             /\ work' = [work EXCEPT ![u] = FALSE]
             /\ home' = IF ReleaseIdle THEN [home EXCEPT ![u] = 0] ELSE home
             /\ UNCHANGED <<status, waiting, hint, falls, reboots, crowded, idleSpawn>>

Next == \/ \E u \in Units : Ask(u) \/ RouteHome(u) \/ RouteFree(u) \/ Finish(u)
        \/ \E s \in Slots : Up(s) \/ Fall(s) \/ Restart(s)
        \/ Reboot

Fairness == /\ \A u \in Units : WF_vars(RouteHome(u)) /\ WF_vars(RouteFree(u))
            /\ \A s \in Slots : WF_vars(Up(s)) /\ WF_vars(Restart(s))

Spec == Init /\ [][Next]_vars /\ Fairness

Served == \A u \in Units : waiting[u] ~> ~waiting[u]
NotCrowded == ~crowded
NoIdleSpawn == ~idleSpawn
HomedHasWork == \A u \in Units : home[u] # 0 => work[u]
=============================================================================
