---------------------------- MODULE DoorUnits ----------------------------
(* The front door of the daemon routing calls of two kinds of unit: a session unit, and the tenant unit of its
   tenant. The ledger names the slot that holds a unit; a slot that falls frees what it held. The door keeps a table of
   hints: where it last sent a unit. A unit that fell from a slot waits for that slot, as the door's table does; under
   WaitTenant the tenant unit waits too. A slot that fell starts again, unless it stopped for good (its restarts ran
   out; only under CanStop); at least one slot never stops for good.

   The session has a run open, or none, or waits for a person after a run failed. Its holder replays an open run: the
   run ends, or the work makes the holder fall. A unit is busy while its work is under way: the session while its run
   is open or a call to it is at its holder, the tenant unit while a call to it is at its holder. A fall counts a unit
   only if the unit was busy at the slot that fell (FallBusy); a fall at a slot where nothing counted was busy counts
   nothing (FallIdle). The door keeps, for each unit, the count c of falls in a row that interrupted its work, and one
   of three states:
     - normal: c < F; the unit is given to a holder as usual, which replays an open run;
     - settling: c reached F; the next holder only writes the outcome of the open run, "unit paused", and does not
       replay it; the session then waits for a person, and the unit is normal again with c = 0;
     - isolated: the holder fell while settling; the door answers every call itself, and gives the unit to no slot,
       except once for each retry of a person, which settles again.
   The work ending while the holder lives sets c to 0. A person sends a new input or a retry; the session takes or
   refuses it by its own rules.

   The rules under test:
     - BlameTenant: falls count the tenant unit too;
     - WaitTenant: for the tenant unit, the door waits for the slot its table names to come back;
     - Cap: c reaching F stops the replays (FALSE: the replays go on);
     - PauseBlocksRead: the door refuses a read to a settling unit;
     - ResumeByAddress: the door makes a settling or isolated unit normal when a retry comes, before the session
       takes or refuses it.

   Every bad-door-*.cfg turns one rule to its wrong side and must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Slots, Session, T, F, MaxFalls, MaxPerson,
          BlameTenant, WaitTenant, CanStop, Cap, PauseBlocksRead, ResumeByAddress

Units == {Session, T}
ASSUME /\ Session # T /\ F \in Nat \ {0} /\ MaxFalls \in Nat /\ MaxPerson \in Nat
       /\ \A b \in {BlameTenant, WaitTenant, CanStop, Cap, PauseBlocksRead, ResumeByAddress} : b \in BOOLEAN

VARIABLES up,       \* the slot is running
          gone,     \* the slot stopped for good
          ledger,   \* the slot that holds the unit, or 0
          table,    \* the door's hint for the unit, or 0
          how,      \* how the holder of the session took it: "replay", or "settle" (write the outcome only)
          state,    \* the door's state of the unit: "normal", "settling", "isolated"
          c,        \* falls in a row that interrupted the work of the unit
          run,      \* the session's log: "idle" (no run open), "open", "waiting" (a run failed, a person decides)
          req,      \* the call to the session: "none", "read", "input", "retry"
          at,       \* where the call to the session is: "door", or "holder"
          tcall,    \* the call to the tenant unit: "idle", "door", "holder"
          falls,    \* falls that were not the session's work
          person,   \* inputs and retries a person sent
          streak,   \* (history) holders of the open run that fell while replaying it, since its work last ended
          refusedRead,     \* (history) the door refused a read to a session unit that was not isolated
          answeredPaused   \* (history) the door answered a call to the tenant unit itself

vars == <<up, gone, ledger, table, how, state, c, run, req, at, tcall, falls, person, streak, refusedRead,
          answeredPaused>>

Min(a, b) == IF a < b THEN a ELSE b

Init == /\ up = [s \in Slots |-> TRUE] /\ gone = [s \in Slots |-> FALSE]
        /\ ledger = [u \in Units |-> 0] /\ table = [u \in Units |-> 0] /\ how = "replay"
        /\ state = [u \in Units |-> "normal"] /\ c = [u \in Units |-> 0]
        /\ run \in {"idle", "open"} /\ req = "none" /\ at = "door" /\ tcall = "idle"
        /\ falls = 0 /\ person = 0 /\ streak = 0 /\ refusedRead = FALSE /\ answeredPaused = FALSE

Busy(u) == IF u = Session THEN run = "open" \/ at = "holder" ELSE tcall = "holder"
Interrupted(s) == {u \in Units : ledger[u] = s /\ Busy(u) /\ (u # T \/ BlameTenant)}

(* The slot goes down: the ledger frees what it held, and a call at it fails with it. *)
Down(s) ==
  /\ up' = [up EXCEPT ![s] = FALSE]
  /\ ledger' = [u \in Units |-> IF ledger[u] = s THEN 0 ELSE ledger[u]]
  /\ how' = IF ledger[Session] = s THEN "replay" ELSE how
  /\ IF at = "holder" /\ ledger[Session] = s THEN req' = "none" /\ at' = "door" ELSE UNCHANGED <<req, at>>
  /\ tcall' = IF tcall = "holder" /\ ledger[T] = s THEN "idle" ELSE tcall

FallBusy(s) ==
  LET hit == Interrupted(s) IN
  /\ hit # {}
  /\ Down(s)
  /\ c' = [u \in Units |-> IF u \in hit /\ state[u] = "normal" THEN Min(c[u] + 1, F) ELSE c[u]]
  /\ state' = [u \in Units |-> IF u \notin hit THEN state[u]
                               ELSE IF state[u] # "normal" THEN "isolated"
                               ELSE IF Cap /\ c[u] + 1 >= F THEN "settling" ELSE "normal"]
  /\ streak' = IF ledger[Session] = s /\ run = "open" /\ how = "replay" THEN Min(streak + 1, F + 1) ELSE streak

FallIdle(s) == /\ Interrupted(s) = {} /\ Down(s) /\ UNCHANGED <<c, state, streak>>

(* A fall that is not the session's work. *)
Fall == /\ falls < MaxFalls
        /\ \E s \in Slots : up[s] /\ (FallBusy(s) \/ FallIdle(s))
        /\ falls' = falls + 1
        /\ UNCHANGED <<gone, table, run, person, refusedRead, answeredPaused>>

RestartOf(s) == /\ ~up[s] /\ ~gone[s] /\ up' = [up EXCEPT ![s] = TRUE]
                /\ UNCHANGED <<gone, ledger, table, how, state, c, run, req, at, tcall, falls, person, streak,
                               refusedRead, answeredPaused>>
Restart == \E s \in Slots : RestartOf(s)

StopForGood == \E s \in Slots : /\ CanStop /\ ~up[s] /\ ~gone[s]
                                /\ Cardinality({x \in Slots : gone[x]}) + 1 < Cardinality(Slots)
                                /\ gone' = [gone EXCEPT ![s] = TRUE]
                                /\ UNCHANGED <<up, ledger, table, how, state, c, run, req, at, tcall, falls, person,
                                               streak, refusedRead, answeredPaused>>

(* Where the door sends a call to u: the slot its table names while that slot runs; while it is down, a session
   unit waits for it, the tenant unit waits only under WaitTenant; else any running slot. *)
Waits(u) == table[u] # 0 /\ ~up[table[u]] /\ (u # T \/ WaitTenant)
Choices(u) == IF table[u] # 0 /\ up[table[u]] THEN {table[u]}
              ELSE IF Waits(u) THEN {}
              ELSE {s \in Slots : up[s]}

Mode(st) == IF st = "normal" THEN "replay" ELSE "settle"

(* The daemon gives a session that has a run open and no holder back to a slot. *)
Reassign == /\ ledger[Session] = 0 /\ run = "open" /\ state[Session] # "isolated"
            /\ \E s \in Choices(Session) : /\ ledger' = [ledger EXCEPT ![Session] = s]
                                           /\ table' = [table EXCEPT ![Session] = s]
            /\ how' = Mode(state[Session])
            /\ UNCHANGED <<up, gone, state, c, run, req, at, tcall, falls, person, streak, refusedRead,
                           answeredPaused>>

AskRead == /\ req = "none" /\ req' = "read"
           /\ UNCHANGED <<up, gone, ledger, table, how, state, c, run, at, tcall, falls, person, streak, refusedRead,
                          answeredPaused>>

AskAdvance == /\ req = "none" /\ person < MaxPerson
              /\ req' \in {"input", "retry"} /\ person' = person + 1
              /\ UNCHANGED <<up, gone, ledger, table, how, state, c, run, at, tcall, falls, streak, refusedRead,
                             answeredPaused>>

(* The calls the door answers itself. *)
Blocked(k) == \/ state[Session] = "isolated" /\ k # "retry"
              \/ PauseBlocksRead /\ state[Session] = "settling" /\ k = "read"

Refuse == /\ req # "none" /\ at = "door" /\ Blocked(req)
          /\ refusedRead' = (refusedRead \/ (req = "read" /\ state[Session] # "isolated"))
          /\ req' = "none"
          /\ UNCHANGED <<up, gone, ledger, table, how, state, c, run, at, tcall, falls, person, streak,
                         answeredPaused>>

(* The door sends the call to a slot; the gate there answers a redirect naming the holder, or takes the call, and
   the slot takes the unit if it does not hold it. *)
Forward == /\ req # "none" /\ at = "door" /\ ~Blocked(req)
           /\ \E s \in Choices(Session) :
                IF ledger[Session] # 0 /\ ledger[Session] # s
                THEN /\ table' = [table EXCEPT ![Session] = ledger[Session]]
                     /\ UNCHANGED <<ledger, how, state, c, at>>
                ELSE LET lifted == ResumeByAddress /\ req = "retry" /\ state[Session] # "normal"
                         st == IF lifted THEN "normal" ELSE state[Session]
                     IN /\ ledger' = [ledger EXCEPT ![Session] = s]
                        /\ table' = [table EXCEPT ![Session] = s]
                        /\ how' = IF ledger[Session] = s /\ ~lifted THEN how ELSE Mode(st)
                        /\ state' = [state EXCEPT ![Session] = st]
                        /\ c' = IF lifted THEN [c EXCEPT ![Session] = 0] ELSE c
                        /\ at' = "holder"
           /\ UNCHANGED <<up, gone, run, req, tcall, falls, person, streak, refusedRead, answeredPaused>>

(* The holder of a settle-only handoff writes the outcome of the open run without replaying it, and the session waits
   for a person; or writing it makes the holder fall too. *)
Settle == \E s \in Slots :
  /\ ledger[Session] = s /\ how = "settle"
  /\ \/ /\ run' = IF run = "open" THEN "waiting" ELSE run
        /\ state' = [state EXCEPT ![Session] = "normal"]
        /\ c' = [c EXCEPT ![Session] = 0]
        /\ how' = "replay" /\ streak' = 0
        /\ UNCHANGED <<up, gone, ledger, table, req, at, tcall, falls, person, refusedRead, answeredPaused>>
     \/ /\ run = "open" /\ FallBusy(s)
        /\ UNCHANGED <<gone, table, run, falls, person, refusedRead, answeredPaused>>

(* The holder replays the open run: the run ends, or the work makes the holder fall. *)
Work == \E s \in Slots :
  /\ ledger[Session] = s /\ how = "replay" /\ run = "open"
  /\ \/ /\ run' = "idle" /\ streak' = 0
        /\ c' = [c EXCEPT ![Session] = IF at = "holder" THEN c[Session] ELSE 0]
        /\ UNCHANGED <<up, gone, ledger, table, how, state, req, at, tcall, falls, person, refusedRead,
                       answeredPaused>>
     \/ /\ FallBusy(s)
        /\ UNCHANGED <<gone, table, run, falls, person, refusedRead, answeredPaused>>

(* The holder answers the call. The session takes a new input, which opens a run, ending the wait for a person; it
   takes a retry only while it waits for a person, and may refuse it then too (another run named, nothing pending). *)
Serve == /\ at = "holder" /\ how = "replay"
         /\ \/ req = "read" /\ run' = run
            \/ req = "input" /\ run' = "open"
            \/ req = "retry" /\ run = "waiting" /\ run' = "open"
            \/ req = "retry" /\ run' = run
         /\ req' = "none" /\ at' = "door"
         /\ c' = [c EXCEPT ![Session] = IF run' = "open" THEN c[Session] ELSE 0]
         /\ UNCHANGED <<up, gone, ledger, table, how, state, tcall, falls, person, streak, refusedRead,
                        answeredPaused>>

AskT == /\ tcall = "idle" /\ tcall' = "door"
        /\ UNCHANGED <<up, gone, ledger, table, how, state, c, run, req, at, falls, person, streak, refusedRead,
                       answeredPaused>>

RefuseT == /\ tcall = "door" /\ state[T] = "isolated"
           /\ tcall' = "idle" /\ answeredPaused' = TRUE
           /\ UNCHANGED <<up, gone, ledger, table, how, state, c, run, req, at, falls, person, streak, refusedRead>>

RouteT == /\ tcall = "door" /\ state[T] # "isolated"
          /\ \E s \in Choices(T) :
               IF ledger[T] # 0 /\ ledger[T] # s
               THEN /\ table' = [table EXCEPT ![T] = ledger[T]]
                    /\ UNCHANGED <<ledger, tcall>>
               ELSE /\ ledger' = [ledger EXCEPT ![T] = s]
                    /\ table' = [table EXCEPT ![T] = s]
                    /\ tcall' = "holder"
          /\ UNCHANGED <<up, gone, how, state, c, run, req, at, falls, person, streak, refusedRead, answeredPaused>>

ServeT == /\ tcall = "holder" /\ tcall' = "idle"
          /\ c' = [c EXCEPT ![T] = 0]
          /\ state' = [state EXCEPT ![T] = IF state[T] = "settling" THEN "normal" ELSE state[T]]
          /\ UNCHANGED <<up, gone, ledger, table, how, run, req, at, falls, person, streak, refusedRead,
                         answeredPaused>>

Next == \/ AskRead \/ AskAdvance \/ Refuse \/ Forward \/ Serve
        \/ Reassign \/ Settle \/ Work
        \/ AskT \/ RefuseT \/ RouteT \/ ServeT
        \/ Fall \/ Restart \/ StopForGood

Fairness == /\ WF_vars(Refuse) /\ WF_vars(Forward) /\ WF_vars(Serve)
            /\ WF_vars(Reassign) /\ WF_vars(Settle) /\ WF_vars(Work)
            /\ WF_vars(RefuseT) /\ WF_vars(RouteT) /\ WF_vars(ServeT)
            /\ \A s \in Slots : WF_vars(RestartOf(s))

Spec == Init /\ [][Next]_vars /\ Fairness

(* The session is paused: it waits for a person, or the door holds its open run back from replay. *)
Paused == run = "waiting" \/ (run = "open" /\ state[Session] # "normal")

TenantNotPaused == state[T] = "normal" /\ ~answeredPaused
ReadsNotRefused == ~refusedRead
ReplayBounded == streak <= F
PauseEndsOnlyByAcceptance == [][Paused /\ ~Paused' => run = "waiting" /\ run' = "open"]_vars
RunEnds == run = "open" ~> (run # "open" \/ state[Session] = "isolated")
SessionAnswered == req # "none" ~> req = "none"
TenantServed == tcall # "idle" ~> tcall = "idle"

(* Witnesses: each reach-door-*.cfg must violate one, which shows that the path it names is reachable. *)
W_NoIsolation == state[Session] # "isolated"
W_NoPause == run # "waiting"
=============================================================================
