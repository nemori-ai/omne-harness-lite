---------------------------- MODULE Locality ----------------------------
(* One work unit that several worker processes can hold, one at a time, and the things a process keeps in its
   memory for the unit. The ledger names the holder. A process that falls loses what it kept; the ledger frees what
   it held. The holder may also let an idle unit go.

   Three kinds of thing hang on the unit:
     - a body: state that is nowhere in storage (a connection, a call under way, what a client reported). It is made
       by the holder and lives in that process;
     - a job: work the whole machine does once at a time for the unit;
     - a debt: a fact a process commits to storage that the job has to pay.

   A call asking "is there a body?" arrives at any running process. A single process would answer yes while the body
   lives and no otherwise. The rules under test make several processes answer the same:
     - Forward: a process with no body of the unit asks the ledger for the holder and asks it;
     - DropOnRelease: a process that lets the unit go drops the bodies it kept for it;
     - OnTimeout: an ask that got no answer is answered "unknown", never "no";
     - JobAt: only the holder does the job;
     - Wake: a commit is noticed in every process, so the holder's job hears of a debt whoever committed it; and a
       process that comes to hold the unit looks once.

   Properties: a definite answer was true at some moment of the call (NoWrongDefinite); a body in a running process
   is in the holder (BodyAtHolder); at most one process does the job at a time (OneDoer); a debt is paid in the end
   (Paid). Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Procs, Forward, DropOnRelease, OnTimeout, JobAt, Wake, MaxFalls, MaxDebts

ASSUME /\ Forward \in BOOLEAN /\ DropOnRelease \in BOOLEAN
       /\ OnTimeout \in {"unknown", "no"} /\ JobAt \in {"holder", "any"} /\ Wake \in {"notice", "local"}

None == 0
ASSUME None \notin Procs

VARIABLES up,      \* the process runs
          holder,  \* the ledger: the process that holds the unit, or None
          body,    \* the process keeps a body of the unit
          owed,    \* a debt is in storage, not paid
          woken,   \* the job of the process was told to look
          doing,   \* the process is doing the job
          falls, debts,
          call,    \* the one call: its phase, where it arrived, whom it asked, its answer
          sawYes, sawNo  \* whether the true answer was yes, was no, at some moment of the call

vars == <<up, holder, body, owed, woken, doing, falls, debts, call, sawYes, sawNo>>

Idle == [phase |-> "idle", at |-> None, asked |-> None, answer |-> "none"]

(* What one process would answer: the body the holder keeps. *)
Truth(h, b) == h # None /\ b[h]

Init == /\ up = [p \in Procs |-> TRUE] /\ holder = None /\ body = [p \in Procs |-> FALSE]
        /\ owed = FALSE /\ woken = [p \in Procs |-> FALSE] /\ doing = [p \in Procs |-> FALSE]
        /\ falls = 0 /\ debts = 0 /\ call = Idle /\ sawYes = FALSE /\ sawNo = FALSE

(* A running process takes the free unit, and its job looks once. *)
Claim(p) == /\ up[p] /\ holder = None /\ holder' = p
            /\ woken' = [woken EXCEPT ![p] = TRUE]
            /\ UNCHANGED <<up, body, owed, doing, falls, debts, call>>

Fall(p) == /\ up[p] /\ falls < MaxFalls /\ falls' = falls + 1
           /\ up' = [up EXCEPT ![p] = FALSE] /\ body' = [body EXCEPT ![p] = FALSE]
           /\ woken' = [woken EXCEPT ![p] = FALSE] /\ doing' = [doing EXCEPT ![p] = FALSE]
           /\ holder' = IF holder = p THEN None ELSE holder
           /\ UNCHANGED <<owed, debts, call>>

Restart(p) == /\ ~up[p] /\ up' = [up EXCEPT ![p] = TRUE]
              /\ UNCHANGED <<holder, body, owed, woken, doing, falls, debts, call>>

(* The holder lets an idle unit go. *)
Release(p) == /\ holder = p /\ ~doing[p] /\ ~owed /\ holder' = None
              /\ body' = IF DropOnRelease THEN [body EXCEPT ![p] = FALSE] ELSE body
              /\ UNCHANGED <<up, owed, woken, doing, falls, debts, call>>

Begin(p) == /\ holder = p /\ up[p] /\ ~body[p] /\ body' = [body EXCEPT ![p] = TRUE]
            /\ UNCHANGED <<up, holder, owed, woken, doing, falls, debts, call>>

End(p) == /\ holder = p /\ body[p] /\ body' = [body EXCEPT ![p] = FALSE]
          /\ UNCHANGED <<up, holder, owed, woken, doing, falls, debts, call>>

(* Any running process commits a debt. *)
Write(q) == /\ up[q] /\ ~owed /\ debts < MaxDebts /\ debts' = debts + 1 /\ owed' = TRUE
            /\ woken' = IF Wake = "notice" THEN [p \in Procs |-> woken[p] \/ up[p]]
                        ELSE [woken EXCEPT ![q] = TRUE]
            /\ UNCHANGED <<up, holder, body, doing, falls, call>>

Mine(p) == JobAt = "any" \/ holder = p

JobLooks(p) == /\ up[p] /\ woken[p] /\ ~doing[p]
               /\ woken' = [woken EXCEPT ![p] = FALSE]
               /\ doing' = [doing EXCEPT ![p] = owed /\ Mine(p)]
               /\ UNCHANGED <<up, holder, body, owed, falls, debts, call>>

JobEnds(p) == /\ doing[p] /\ doing' = [doing EXCEPT ![p] = FALSE] /\ owed' = FALSE
              /\ UNCHANGED <<up, holder, body, woken, falls, debts, call>>

Arrive(q) == /\ call.phase = "idle" /\ up[q]
             /\ call' = [phase |-> "arrived", at |-> q, asked |-> None, answer |-> "none"]
             /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

Answered(said) == call' = [call EXCEPT !.phase = "answered", !.answer = said]

(* The process the call arrived at answers, or asks the holder. *)
Here == /\ call.phase = "arrived" /\ up[call.at]
        /\ IF body[call.at] THEN Answered("yes")
           ELSE IF ~Forward \/ holder = None \/ holder = call.at THEN Answered("no")
           ELSE call' = [call EXCEPT !.phase = "asked", !.asked = holder]
        /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

HolderSays == /\ call.phase = "asked" /\ up[call.asked]
              /\ Answered(IF body[call.asked] THEN "yes" ELSE "no")
              /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

(* No answer came: the asked process fell, or the message was lost. *)
NoAnswer == /\ call.phase = "asked"
            /\ Answered(IF ~up[call.asked] THEN "unavailable" ELSE OnTimeout)
            /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

(* The process the call arrived at fell before it answered. *)
Dropped == /\ call.phase \in {"arrived", "asked"} /\ ~up[call.at] /\ Answered("unavailable")
           /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

Forget == /\ call.phase = "answered" /\ call' = Idle
          /\ UNCHANGED <<up, holder, body, owed, woken, doing, falls, debts>>

Step == \/ \E p \in Procs : Claim(p) \/ Fall(p) \/ Restart(p) \/ Release(p) \/ Begin(p) \/ End(p)
                             \/ Write(p) \/ JobLooks(p) \/ JobEnds(p) \/ Arrive(p)
        \/ Here \/ HolderSays \/ NoAnswer \/ Dropped \/ Forget

(* The true answer is watched from the moment the call arrives until it is answered. *)
Watch == LET open == call'.phase \in {"arrived", "asked"}
             fresh == call.phase = "idle"
             now == Truth(holder', body')
         IN /\ sawYes' = IF call'.phase = "idle" THEN FALSE
                         ELSE IF fresh THEN Truth(holder, body) \/ now
                         ELSE IF open \/ call.phase \in {"arrived", "asked"} THEN sawYes \/ now ELSE sawYes
            /\ sawNo' = IF call'.phase = "idle" THEN FALSE
                        ELSE IF fresh THEN ~Truth(holder, body) \/ ~now
                        ELSE IF open \/ call.phase \in {"arrived", "asked"} THEN sawNo \/ ~now ELSE sawNo

Next == Step /\ Watch

Fairness == /\ \A p \in Procs : WF_vars(Restart(p) /\ Watch) /\ WF_vars(JobLooks(p) /\ Watch)
                                /\ WF_vars(JobEnds(p) /\ Watch)
            /\ WF_vars((\E p \in Procs : Claim(p)) /\ Watch)

Spec == Init /\ [][Next]_vars /\ Fairness

NoWrongDefinite == call.phase = "answered" =>
                     /\ call.answer = "yes" => sawYes
                     /\ call.answer = "no" => sawNo
BodyAtHolder == \A p \in Procs : up[p] /\ body[p] => holder = p
OneDoer == Cardinality({p \in Procs : doing[p]}) <= 1
Paid == owed ~> ~owed
=============================================================================
