---------------------------- MODULE WarmFirst ----------------------------
(* Several requests that share one uncached prefix start at about the same time: the first
   requests of sub-sessions made in one step, or parallel named calls. The upstream makes an
   entry readable only when the response of the request that writes it has started. So a
   request that begins earlier writes the whole prefix again.

   The gate lets one request go first and holds the others until its response starts, it
   fails, or a wait limit runs out. Bugs names one defect at a time; each bad-*.cfg must end
   in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Members,   \* the requests of one group
  WaitLimit, \* ticks a held request waits before it goes anyway
  MaxTime,
  MayFail,   \* TRUE when a request may fail before its response starts
  MayHang,   \* TRUE when the first request may never start its response
  Bugs

Bug(b) == b \in Bugs
None == "none"

VARIABLES
  state,     \* per member: new | held | sent | started | failed | gone
  leader,    \* the member that went first and has not started, or None
  readable,  \* the upstream has a readable entry for the prefix
  since,     \* per member: the tick it began to wait
  cold,      \* requests that wrote the whole prefix
  excused,   \* failures and wait limits that happened
  now

vars == <<state, leader, readable, since, cold, excused, now>>

States == {"new", "held", "sent", "started", "failed", "gone"}

TypeOK ==
  /\ state \in [Members -> States]
  /\ leader \in Members \cup {None}
  /\ readable \in BOOLEAN
  /\ cold \in 0..Cardinality(Members)
  /\ excused \in Nat
  /\ now \in 0..MaxTime

(* A request goes out. It reads the prefix when an entry is readable, else it writes it. *)
Go(m) ==
  /\ state' = [state EXCEPT ![m] = "sent"]
  /\ cold' = IF readable THEN cold ELSE cold + 1

Arrive(m) ==
  /\ state[m] = "new"
  \* The clock of the model stops at MaxTime: a request arrives while a wait limit can still run out.
  /\ now + WaitLimit <= MaxTime
  /\ IF readable \/ Bug("no-gate")
     THEN /\ Go(m)
          /\ UNCHANGED <<leader, since>>
     ELSE IF leader = None
       THEN /\ Go(m)
            /\ leader' = m
            /\ UNCHANGED since
       ELSE /\ state' = [state EXCEPT ![m] = "held"]
            /\ since' = [since EXCEPT ![m] = now]
            /\ UNCHANGED <<leader, cold>>
  /\ UNCHANGED <<readable, excused, now>>

Release(set) == [m \in Members |-> IF m \in set THEN "sent" ELSE state[m]]

(* The response of a request starts. From here the entry it wrote is readable. *)
Start(m) ==
  /\ state[m] = "sent"
  /\ ~(MayHang /\ m = leader /\ Bug("leader-hangs"))
  /\ readable' = TRUE
  /\ LET held == {x \in Members : state[x] = "held"}
     IN /\ state' = [x \in Members |-> IF x = m THEN "started" ELSE IF x \in held THEN "sent" ELSE state[x]]
        /\ cold' = cold
  /\ leader' = IF leader = m THEN None ELSE leader
  /\ UNCHANGED <<since, excused, now>>

(* A defective gate lets the held requests go as soon as the first one is on the wire. *)
EarlyRelease ==
  /\ Bug("release-on-send")
  /\ leader # None
  /\ \E m \in Members : state[m] = "held"
  /\ LET held == {x \in Members : state[x] = "held"}
     IN /\ state' = Release(held)
        /\ cold' = IF readable THEN cold ELSE cold + Cardinality(held)
  /\ UNCHANGED <<leader, readable, since, excused, now>>

(* The first request fails before its response starts: one held request takes its place. *)
Fail(m) ==
  /\ MayFail
  /\ state[m] = "sent"
  /\ excused' = excused + 1
  /\ IF m = leader /\ ~Bug("no-promote")
     THEN \/ /\ \E n \in Members : state[n] = "held"
             /\ \E n \in {x \in Members : state[x] = "held"} :
                  /\ state' = [state EXCEPT ![m] = "failed", ![n] = "sent"]
                  /\ leader' = n
                  /\ cold' = IF readable THEN cold ELSE cold + 1
          \/ /\ ~\E n \in Members : state[n] = "held"
             /\ state' = [state EXCEPT ![m] = "failed"]
             /\ leader' = None
             /\ cold' = cold
     ELSE /\ state' = [state EXCEPT ![m] = "failed"]
          /\ leader' = IF m = leader /\ ~Bug("no-promote") THEN None ELSE leader
          /\ cold' = cold
  /\ UNCHANGED <<readable, since, now>>

(* A held request has waited long enough: it goes, whatever the first one does. *)
GiveUp(m) ==
  /\ ~Bug("no-wait-limit")
  /\ state[m] = "held"
  /\ now >= since[m] + WaitLimit
  /\ Go(m)
  /\ excused' = excused + 1
  /\ UNCHANGED <<leader, readable, since, now>>

(* The caller withdraws a held request. *)
Withdraw(m) ==
  /\ state[m] = "held"
  /\ state' = [state EXCEPT ![m] = "gone"]
  /\ UNCHANGED <<leader, readable, since, cold, excused, now>>

Tick ==
  /\ now < MaxTime
  \* Time does not pass a wait limit that is due: the limit fires first.
  /\ \A m \in Members : state[m] = "held" /\ ~Bug("no-wait-limit") => now < since[m] + WaitLimit
  /\ now' = now + 1
  /\ UNCHANGED <<state, leader, readable, since, cold, excused>>

Init ==
  /\ state = [m \in Members |-> "new"]
  /\ leader = None
  /\ readable = FALSE
  /\ since = [m \in Members |-> 0]
  /\ cold = 0
  /\ excused = 0
  /\ now = 0

Next ==
  \/ \E m \in Members : Arrive(m) \/ Start(m) \/ Fail(m) \/ GiveUp(m) \/ Withdraw(m)
  \/ EarlyRelease
  \/ Tick

Fairness ==
  /\ \A m \in Members : WF_vars(Arrive(m)) /\ WF_vars(Start(m)) /\ WF_vars(GiveUp(m))
  /\ WF_vars(Tick)

Spec == Init /\ [][Next]_vars /\ Fairness

(* Without failures and wait limits, the prefix is written once. With them, once more for each. *)
ColdBounded == cold <= 1 + excused

(* A held request never stays held: it goes, or the caller withdraws it. *)
NobodyStuck == \A m \in Members : (state[m] = "held") ~> (state[m] # "held")

(* While a first request is out and not started, nobody else is on the wire unexcused. *)
OneAtATime ==
  leader # None /\ excused = 0 /\ ~readable =>
    Cardinality({m \in Members : state[m] = "sent"}) <= 1

=============================================================================
