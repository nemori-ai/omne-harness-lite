---- MODULE AttentionHost ----
(* The notification host enforcing an attention strategy for one recipient.
   The strategy is an adversary: at any tick it may form a reminder unit with
   any subset of the pending, unreminded notifications, or hold them. The host
   adds two rules on top: a notification is reminded by its deadline (arrival,
   or the last strategy switch, plus the bound of its batch), and the recipient
   is woken at most Cap times in any window of Window ticks. When a deadline
   forces a unit, the host takes along every pending notification whose
   deadline falls before the next wake the cap would allow. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Items, Batches, BatchOf, Bound, Bound2, Window, Cap, Horizon,
          Piggyback,   \* a forced unit takes along what would expire before the next allowed wake
          Force,       \* the host forces a unit at a deadline
          Rebase       \* a switch re-plans pending deadlines from the switch time

VARIABLES now, arr, dl, rem, done, wakes, bound, switched, swAt

vars == <<now, arr, dl, rem, done, wakes, bound, switched, swAt>>
None == Horizon + 100

Pending(i) == arr[i] # None /\ ~done[i] /\ ~rem[i]
WakesIn(t) == {w \in wakes : w + Window > t /\ w <= t}
CapAllows(t) == Cardinality(WakesIn(t)) < Cap
\* the first tick after t at which one more wake would be allowed, counting a wake at t
NextAllowed(t) ==
  LET ws == wakes \cup {t}
      ok(u) == Cardinality({w \in ws : w + Window > u /\ w <= u}) < Cap
  IN IF \E u \in (t+1)..(t+Window) : ok(u) THEN CHOOSE u \in (t+1)..(t+Window) : ok(u) /\ \A v \in (t+1)..(u-1) : ~ok(v)
     ELSE t + Window
Overdue(t) == \E i \in Items : Pending(i) /\ dl[i] <= t
\* every unit takes along what would expire before the next wake the cap allows
TakeAlong(t) == IF Piggyback THEN {i \in Items : Pending(i) /\ dl[i] < NextAllowed(t)} ELSE {}
Max(a, b) == IF a >= b THEN a ELSE b

Init ==
  /\ now = 0
  /\ arr = [i \in Items |-> None] /\ dl = [i \in Items |-> None]
  /\ rem = [i \in Items |-> FALSE] /\ done = [i \in Items |-> FALSE]
  /\ wakes = {} /\ bound = Bound /\ switched = FALSE /\ swAt = 0

Arrive(i) ==
  /\ arr[i] = None
  /\ arr' = [arr EXCEPT ![i] = now]
  /\ dl' = [dl EXCEPT ![i] = now + bound[BatchOf[i]]]
  /\ UNCHANGED <<now, rem, done, wakes, bound, switched, swAt>>

Handle(i) ==
  /\ arr[i] # None /\ ~done[i]
  /\ done' = [done EXCEPT ![i] = TRUE]
  /\ UNCHANGED <<now, arr, dl, rem, wakes, bound, switched, swAt>>

StrategyUnit(S) ==
  /\ S # {} /\ \A i \in S : Pending(i)
  /\ now \notin wakes /\ CapAllows(now)
  /\ rem' = [i \in Items |-> rem[i] \/ i \in S \/ i \in TakeAlong(now)]
  /\ wakes' = wakes \cup {now}
  /\ UNCHANGED <<now, arr, dl, done, bound, switched, swAt>>

ForcedUnit ==
  /\ Force /\ Overdue(now) /\ now \notin wakes /\ CapAllows(now)
  /\ LET due == {i \in Items : Pending(i) /\ dl[i] <= now} \cup TakeAlong(now)
     IN rem' = [i \in Items |-> rem[i] \/ i \in due]
  /\ wakes' = wakes \cup {now}
  /\ UNCHANGED <<now, arr, dl, done, bound, switched, swAt>>

Switch ==
  /\ ~switched
  /\ switched' = TRUE /\ bound' = Bound2 /\ swAt' = now
  /\ dl' = [i \in Items |-> IF Pending(i) /\ Rebase THEN now + Bound2[BatchOf[i]] ELSE dl[i]]
  /\ UNCHANGED <<now, arr, rem, done, wakes>>

\* time passes; it waits only while the host could and should act on a due deadline
Tick ==
  /\ now < Horizon
  /\ ~(Force /\ Overdue(now) /\ CapAllows(now))
  /\ now' = now + 1
  /\ UNCHANGED <<arr, dl, rem, done, wakes, bound, switched, swAt>>

Next ==
  \/ \E i \in Items : Arrive(i) \/ Handle(i)
  \/ \E S \in SUBSET Items : StrategyUnit(S)
  \/ ForcedUnit \/ Switch \/ Tick

Spec == Init /\ [][Next]_vars

(* ---- Properties ---- *)
\* whenever a deadline is due, the host is able to wake the recipient
DeadlineFeasible == Overdue(now) => CapAllows(now)
\* never more than Cap wakes in a window
CapRespected == \A t \in 0..Horizon : Cardinality(WakesIn(t)) <= Cap
\* no pending notification is past its deadline once time has moved on
Bounded == \A i \in Items : Pending(i) => dl[i] >= now
\* a pending deadline never lies beyond what the current strategy promises from arrival or the switch
Promised == \A i \in Items : Pending(i) => dl[i] <= Max(arr[i], swAt) + bound[BatchOf[i]]
====
