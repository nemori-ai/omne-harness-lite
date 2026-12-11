---------------------------- MODULE DoorUnits ----------------------------
(* The front door of the daemon routing calls of two kinds of unit: a session unit, and the tenant unit of its
   tenant. The ledger names the slot that holds a unit; a slot that falls frees what it held. The door keeps a table of
   hints: where it last sent a unit. At a slot the gate claims a free unit, serves a unit it holds, and answers a
   redirect naming the holder for a unit held elsewhere; the door then learns the holder.

   The door keeps fall accounting: the units it sent to a slot since its last fall are suspects when it falls, and a
   unit blamed MaxPoison times is paused; a call to a paused unit is answered "paused". The poison session makes the
   slot that serves it fall. A slot that fell starts again, unless it stopped for good (its restarts ran out; only
   under CanStop); at least one slot never stops for good. A session unit waits for the slot it fell from, as the
   door's table does, so the poison is checked where no slot stops for good.

   The rules under test:
     - BlameTenant: the fall accounting may blame the tenant unit;
     - WaitTenant: for the tenant unit, the door waits for the slot its table names to come back, as it does for a
       session unit whose work is under way there.

   Properties: the tenant unit is never paused (TenantNotPaused); the poison session ends paused (PoisonPaused); a
   call to the tenant unit is answered in the end (TenantServed). Every bad-*.cfg drops one rule and must end in a
   violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Slots, Poison, T, BlameTenant, WaitTenant, CanStop, MaxPoison, MaxFalls

Units == {Poison, T}
ASSUME Poison # T /\ BlameTenant \in BOOLEAN /\ WaitTenant \in BOOLEAN /\ CanStop \in BOOLEAN

VARIABLES up,       \* the slot is running
          gone,     \* the slot stopped for good
          ledger,   \* the slot that holds the unit, or 0
          table,    \* the door's hint for the unit, or 0
          given,    \* the units the door sent to the slot since its last fall
          blamed,   \* the falls the unit was blamed for
          paused,   \* the unit is paused
          waiting,  \* a call to the unit waits at the door
          falls,    \* falls that were not the poison's
          answeredPaused \* a call to the tenant unit was answered "paused"

vars == <<up, gone, ledger, table, given, blamed, paused, waiting, falls, answeredPaused>>

Init == /\ up = [s \in Slots |-> TRUE] /\ gone = [s \in Slots |-> FALSE]
        /\ ledger = [u \in Units |-> 0] /\ table = [u \in Units |-> 0] /\ given = [s \in Slots |-> {}]
        /\ blamed = [u \in Units |-> 0] /\ paused = [u \in Units |-> FALSE] /\ waiting = [u \in Units |-> FALSE]
        /\ falls = 0 /\ answeredPaused = FALSE

(* The slot falls: the ledger frees what it held, and its suspects are blamed. *)
FallOf(s) ==
  LET suspects == IF BlameTenant THEN given[s] ELSE given[s] \ {T}
  IN /\ up' = [up EXCEPT ![s] = FALSE]
     /\ ledger' = [u \in Units |-> IF ledger[u] = s THEN 0 ELSE ledger[u]]
     /\ given' = [given EXCEPT ![s] = {}]
     /\ blamed' = [u \in Units |-> IF u \in suspects THEN blamed[u] + 1 ELSE blamed[u]]
     /\ paused' = [u \in Units |-> paused[u] \/ (u \in suspects /\ blamed[u] + 1 >= MaxPoison)]

Ask(u) == /\ ~waiting[u] /\ waiting' = [waiting EXCEPT ![u] = TRUE]
          /\ UNCHANGED <<up, gone, ledger, table, given, blamed, paused, falls, answeredPaused>>

(* Where the door sends a call to u: the slot its table names while that slot runs; while it is down, a session
   unit waits for it, the tenant unit waits only under WaitTenant; else any running slot. *)
Waits(u) == table[u] # 0 /\ ~up[table[u]] /\ (u # T \/ WaitTenant)
Choices(u) == IF table[u] # 0 /\ up[table[u]] THEN {table[u]}
              ELSE IF Waits(u) THEN {}
              ELSE {s \in Slots : up[s]}

PausedAnswer(u) == /\ waiting[u] /\ paused[u]
                   /\ waiting' = [waiting EXCEPT ![u] = FALSE]
                   /\ answeredPaused' = (answeredPaused \/ u = T)
                   /\ UNCHANGED <<up, gone, ledger, table, given, blamed, paused, falls>>

(* The gate of s answers the call to u. *)
Route(u) ==
  /\ waiting[u] /\ ~paused[u]
  /\ \E s \in Choices(u) :
       IF ledger[u] # 0 /\ ledger[u] # s
       THEN /\ table' = [table EXCEPT ![u] = ledger[u]]   \* a redirect: the door learns the holder
            /\ UNCHANGED <<up, gone, ledger, given, blamed, paused, waiting, falls, answeredPaused>>
       ELSE IF u = Poison
       THEN /\ table' = [table EXCEPT ![u] = s]
            /\ LET g == [given EXCEPT ![s] = given[s] \cup {u}] IN
               LET suspects == IF BlameTenant THEN g[s] ELSE g[s] \ {T} IN
                 /\ up' = [up EXCEPT ![s] = FALSE]
                 /\ ledger' = [v \in Units |-> IF ledger[v] = s THEN 0 ELSE ledger[v]]
                 /\ given' = [g EXCEPT ![s] = {}]
                 /\ blamed' = [v \in Units |-> IF v \in suspects THEN blamed[v] + 1 ELSE blamed[v]]
                 /\ paused' = [v \in Units |-> paused[v] \/ (v \in suspects /\ blamed[v] + 1 >= MaxPoison)]
            /\ waiting' = [waiting EXCEPT ![u] = FALSE]   \* the call fails with its slot
            /\ UNCHANGED <<gone, falls, answeredPaused>>
       ELSE /\ ledger' = [ledger EXCEPT ![u] = s]
            /\ table' = [table EXCEPT ![u] = s]
            /\ given' = [given EXCEPT ![s] = given[s] \cup {u}]
            /\ waiting' = [waiting EXCEPT ![u] = FALSE]
            /\ UNCHANGED <<up, gone, blamed, paused, falls, answeredPaused>>

Fall == /\ falls < MaxFalls
        /\ \E s \in Slots : up[s] /\ FallOf(s)
        /\ falls' = falls + 1
        /\ UNCHANGED <<gone, table, waiting, answeredPaused>>

Restart == \E s \in Slots : /\ ~up[s] /\ ~gone[s] /\ up' = [up EXCEPT ![s] = TRUE]
                            /\ UNCHANGED <<gone, ledger, table, given, blamed, paused, waiting, falls, answeredPaused>>

StopForGood == \E s \in Slots : /\ CanStop /\ ~up[s] /\ ~gone[s]
                                /\ Cardinality({x \in Slots : gone[x]}) + 1 < Cardinality(Slots)
                                /\ gone' = [gone EXCEPT ![s] = TRUE]
                                /\ UNCHANGED <<up, ledger, table, given, blamed, paused, waiting, falls, answeredPaused>>

Next == \/ \E u \in Units : Ask(u) \/ Route(u) \/ PausedAnswer(u)
        \/ Fall \/ Restart \/ StopForGood

Fairness == /\ \A u \in Units : WF_vars(Route(u)) /\ WF_vars(PausedAnswer(u))
            /\ WF_vars(Ask(Poison))
            /\ \A s \in Slots : WF_vars(/\ ~up[s] /\ ~gone[s] /\ up' = [up EXCEPT ![s] = TRUE]
                                        /\ UNCHANGED <<gone, ledger, table, given, blamed, paused, waiting, falls, answeredPaused>>)

Spec == Init /\ [][Next]_vars /\ Fairness

TenantNotPaused == ~paused[T] /\ ~answeredPaused
PoisonPaused == <>paused[Poison]
TenantServed == waiting[T] ~> ~waiting[T]
=============================================================================
