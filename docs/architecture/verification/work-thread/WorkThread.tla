----------------------------- MODULE WorkThread -----------------------------
(* One thread of work and the sessions it goes through. The thread and its sessions are separate
   aggregates in one transaction domain, so a fact of the thread and a fact of a session can stand in
   one commit. Every action below is one commit, or what a person does, or a call ending on its own.
   Nothing here lives in memory only: a crash between two actions loses nothing, so it needs no action.

   The thread owns what arrives and what the person set; a session owns its Run and its calls.

   Rules under test; a bad-*.cfg names in Off the rule it drops and must fail, with exit 12, on the
   last property it lists:
     - "changeover-in-one": closing a session and opening the next one is one commit.
     - "baton-is-the-origin": the baton stands in the next session from its creation, not as an input.
     - "taken-is-carried": what the handed-off Run had taken is settled with the input that goes on.
     - "carried-is-not-retaken": what is carried does not go back among the waiting inputs.
     - "quiet-after-stop": a handed-off Run that was cancelled leaves no input that goes on.
     - "stop-reaches-the-gap": a stop that finds no Run settles the input that goes on.
     - "fault-hands-off": a handed-off Run that a fault ends is handed off all the same.
     - "only-current-starts": only the session the thread is at starts a Run.
     - "guard-awaited": no handoff while something in the Run still awaits a call.
     - "limit": past the limit a thread hands off only while the person lifted it.
     - "settle-with-input": a background outcome and the input it causes are one commit.
     - "closed-takes-outcomes": an outcome reaches the thread also when its session is closed.
     - "stopped-is-quiet": the outcome of a call the person stopped does not wake.
     - "number-by-thread": the short number of a background call is given out by the thread.
     - "archive-asks-every-call": archiving withdraws the calls of every session of the thread.
     - "release-waits-for-all": a scope waits for the calls of every session under it.
     - "release-waits-for-cut": a scope waits also for the calls a Run dropped before they ended.
     - "judge-by-thread": an action is judged by how the thread stands now.
     - "withdrawn-is-silent": a call that archiving withdrew acts no more, unarchived or not.      *)
EXTENDS Naturals, FiniteSets

CONSTANTS Said,        \* what persons and systems send
          Calls,       \* tool calls that may outlive the Run that made them
          Last,        \* the number of sessions the model may open
          Limit,       \* how many handoffs a thread takes unless the limit is lifted
          Acts,        \* what may happen besides the ordinary course
          Off          \* the rules dropped

Sessions == 1 .. Last
Generations == 1 .. 2
SaidIn(x) == <<"said", x>>
GoOn(s) == <<"go", s>>
Outcome(c) == <<"out", c>>
Inputs == {SaidIn(x) : x \in Said} \cup {GoOn(s) : s \in 2 .. Last} \cup {Outcome(c) : c \in Calls}

Holds(rule) == rule \notin Off
Allowed(act) == act \in Acts

VARIABLES
  life,      \* the thread: "open" or "archived"
  cur,       \* the session the thread is at
  gen,       \* the generation of the scope the thread holds things under
  released,  \* the generations whose scope has been released
  lifted,    \* the person lifted the limit
  reached,   \* the session the thread was at, or going to, when the limit last came back
  allow,     \* what the person allows now
  awaits,    \* the thread waits for a person
  numbers,   \* the short numbers given to background calls
  inbox,     \* what became of each input
  named,     \* the first batch of the Run, as far as it was not taken yet
  wakes,     \* whether the input may start a Run
  with,      \* a carried input is settled with GoOn(with)
  reads,     \* how often an input was taken, less the times a failure gave it back
  answered,  \* the conclusion of the Run that answered each input
  sess,      \* each session: "none", "open", "closed"
  base,      \* the session knows what went before it
  run,       \* the Run of each session: "none", "going", "handing"
  handed,    \* the baton was adopted in this session
  ended,     \* the conclusion of the last Run of each session
  copy,      \* what was allowed when a session closed; read only without "judge-by-thread"
  call,      \* each call: "idle", "front" (awaited), "back", "cut" (dropped, not ended), "done"
  callAt,    \* the session and the generation of a call
  told,      \* where the outcome of a background call went: "none", "input", "kept"
  stopped,   \* the person stopped the call
  withdrawn, \* archiving withdrew the call
  acted,     \* how the thread stood each time a program in the background acted
  still,     \* the person stopped the work and nothing that wakes has come since
  broken     \* the step properties that a step broke

thread == <<life, cur, gen, released, lifted, reached, allow, awaits, numbers>>
input == <<inbox, named, wakes, with, reads, answered>>
session == <<sess, base, run, handed, ended, copy>>
calls == <<call, callAt, told, stopped, withdrawn, acted>>
vars == <<thread, input, session, calls, still, broken>>

Init ==
  /\ life = "open" /\ cur = 1 /\ gen = 1 /\ released = {}
  /\ lifted = FALSE /\ reached = 1 /\ allow = TRUE /\ awaits = FALSE
  /\ numbers = [c \in Calls |-> 0]
  /\ inbox = [i \in Inputs |-> "unborn"] /\ named = {}
  /\ wakes = [i \in Inputs |-> TRUE] /\ with = [i \in Inputs |-> 0]
  /\ reads = [i \in Inputs |-> 0] /\ answered = [i \in Inputs |-> "none"]
  /\ sess = [s \in Sessions |-> IF s = 1 THEN "open" ELSE "none"]
  /\ base = [s \in Sessions |-> s = 1]
  /\ run = [s \in Sessions |-> "none"] /\ handed = [s \in Sessions |-> FALSE]
  /\ ended = [s \in Sessions |-> "none"] /\ copy = [s \in Sessions |-> TRUE]
  /\ call = [c \in Calls |-> "idle"] /\ callAt = [c \in Calls |-> [s |-> 0, g |-> 0]]
  /\ told = [c \in Calls |-> "none"]
  /\ stopped = [c \in Calls |-> FALSE] /\ withdrawn = [c \in Calls |-> FALSE]
  /\ acted = {} /\ still = FALSE /\ broken = {}

Waiting == {i \in Inputs : inbox[i] = "waiting"}
Taken == {i \in Inputs : inbox[i] = "taken"}
\* A set of inputs with everything carried by one of them.
Of(set) == set \cup {i \in Inputs : inbox[i] = "carried" /\ GoOn(with[i]) \in set}
Front(s) == {c \in Calls : call[c] = "front" /\ callAt[c].s = s}
Back == {c \in Calls : call[c] = "back"}
Move(set, to) == [i \in Inputs |-> IF i \in set THEN to ELSE inbox[i]]
Cut(s) == [c \in Calls |-> IF c \in Front(s) THEN "cut" ELSE call[c]]
Waking(set) == \E i \in set : wakes[i]

--------------------------------------------------------------------------------
(* The thread alone. *)

Accept(x) ==
  /\ life = "open" /\ inbox[SaidIn(x)] = "unborn"
  /\ inbox' = [inbox EXCEPT ![SaidIn(x)] = "waiting"]
  /\ awaits' = FALSE /\ still' = FALSE
  /\ UNCHANGED <<life, cur, gen, released, lifted, reached, allow, numbers, named, wakes, with, reads,
                 answered, session, calls, broken>>

TakeBack(x) ==
  /\ Allowed("take back") /\ life = "open" /\ SaidIn(x) \in Waiting \ named
  /\ inbox' = [inbox EXCEPT ![SaidIn(x)] = "cancelled"]
  /\ UNCHANGED <<thread, named, wakes, with, reads, answered, session, calls, still, broken>>

Lift ==
  /\ Allowed("lift") /\ ~lifted /\ lifted' = TRUE
  /\ UNCHANGED <<life, cur, gen, released, reached, allow, awaits, numbers, input, session, calls, still, broken>>

Unlift ==
  /\ Allowed("lift") /\ lifted /\ lifted' = FALSE
  /\ reached' = IF run[cur] = "handing" THEN cur + 1 ELSE cur
  /\ UNCHANGED <<life, cur, gen, released, allow, awaits, numbers, input, session, calls, still, broken>>

Revoke ==
  /\ Allowed("revoke") /\ allow /\ allow' = FALSE
  /\ UNCHANGED <<life, cur, gen, released, lifted, reached, awaits, numbers, input, session, calls, still, broken>>

--------------------------------------------------------------------------------
(* The thread and a session in one commit. *)

StartRun(s) ==
  /\ life = "open" /\ ~awaits
  /\ IF Holds("only-current-starts") THEN s = cur ELSE sess[s] # "none"
  /\ run[s] = "none"
  /\ Waking(Waiting)
  /\ named' = Waiting
  /\ run' = [run EXCEPT ![s] = "going"]
  /\ base' = IF ~Holds("baton-is-the-origin") /\ s > 1 /\ GoOn(s) \in Waiting
             THEN [base EXCEPT ![s] = TRUE] ELSE base
  /\ broken' = broken \cup (IF still THEN {"restarted"} ELSE {})
  /\ UNCHANGED <<thread, inbox, wakes, with, reads, answered, sess, handed, ended, copy, calls, still>>

\* A step takes one waiting input; a step that takes several is several of these in a row.
Take(i) ==
  /\ run[cur] = "going" /\ i \in Waiting
  /\ inbox' = Move({i}, "taken") /\ named' = named \ {i}
  /\ reads' = [reads EXCEPT ![i] = @ + 1]
  /\ UNCHANGED <<thread, wakes, with, answered, session, calls, still, broken>>

Complete ==
  /\ run[cur] = "going" /\ Front(cur) = {} /\ Waiting = {}
  /\ inbox' = Move(Of(Taken), "answered")
  /\ answered' = [i \in Inputs |-> IF i \in Of(Taken) THEN "completed" ELSE answered[i]]
  /\ run' = [run EXCEPT ![cur] = "none"] /\ ended' = [ended EXCEPT ![cur] = "completed"]
  /\ UNCHANGED <<thread, named, wakes, with, reads, sess, base, handed, copy, calls, still, broken>>

\* A failed Run gives back what it took and waits for a person. With nobody there, what it took and
\* what it was named for are settled with it.
Fail(alone) ==
  /\ Allowed(IF alone THEN "fail alone" ELSE "fail") /\ run[cur] = "going"
  /\ IF alone THEN inbox' = Move(Of(Taken \cup named), "cancelled") /\ UNCHANGED <<reads, awaits>>
     ELSE /\ inbox' = Move(Taken, "waiting") /\ awaits' = TRUE
          /\ reads' = [i \in Inputs |-> IF i \in Taken THEN reads[i] - 1 ELSE reads[i]]
  /\ named' = {}
  /\ run' = [run EXCEPT ![cur] = "none"] /\ ended' = [ended EXCEPT ![cur] = "failed"]
  /\ call' = Cut(cur)
  /\ UNCHANGED <<life, cur, gen, released, lifted, reached, allow, numbers, wakes, with, answered,
                 sess, base, handed, copy, callAt, told, stopped, withdrawn, acted, still, broken>>

--------------------------------------------------------------------------------
(* The changeover: the commit that ends a handed-off Run closes its session and opens the next. *)

Changeover(conclusion) ==
  /\ sess' = [sess EXCEPT ![cur] = "closed", ![cur + 1] = IF Holds("changeover-in-one") THEN "open" ELSE @]
  /\ base' = [base EXCEPT ![cur + 1] = Holds("baton-is-the-origin")]
  /\ copy' = [copy EXCEPT ![cur] = allow]
  /\ run' = [run EXCEPT ![cur] = "none"] /\ ended' = [ended EXCEPT ![cur] = conclusion]
  /\ cur' = IF Holds("changeover-in-one") THEN cur + 1 ELSE cur

HandOff ==
  /\ run[cur] = "going" /\ cur < Last
  /\ Holds("guard-awaited") => Front(cur) = {}
  /\ Holds("limit") => (cur - 1 < Limit \/ lifted)
  /\ run' = [run EXCEPT ![cur] = "handing"] /\ handed' = [handed EXCEPT ![cur] = TRUE]
  /\ UNCHANGED <<thread, input, sess, base, ended, copy, calls, still, broken>>

\* What was named and not taken is still waiting; what was taken goes with the work. A fault that ends
\* the Run in the host's place hands off too, and the thread then waits for a person.
EndHandedOff(fault) ==
  LET go == GoOn(cur + 1)
      gone == Of(Taken)
      to == IF ~Holds("taken-is-carried") THEN "answered"
            ELSE IF ~Holds("carried-is-not-retaken") THEN "waiting" ELSE "carried"
  IN
  /\ run[cur] = "handing"
  /\ fault => Allowed("fault") /\ Holds("fault-hands-off")
  /\ Changeover("handed-off")
  /\ inbox' = [Move(gone, to) EXCEPT ![go] = "waiting"]
  /\ answered' = [i \in Inputs |-> IF i \in gone /\ to = "answered" THEN "handed-off" ELSE answered[i]]
  /\ with' = [i \in Inputs |-> IF i \in gone THEN cur + 1 ELSE with[i]]
  /\ named' = {} /\ awaits' = fault
  /\ UNCHANGED <<life, gen, released, lifted, reached, allow, numbers, wakes, reads, handed, calls, still, broken>>

\* The fault of the variant that ends such a Run as any other failed one.
FailHandedOff ==
  /\ Allowed("fault") /\ ~Holds("fault-hands-off") /\ run[cur] = "handing"
  /\ inbox' = Move(Taken, "waiting") /\ awaits' = TRUE /\ named' = {}
  /\ reads' = [i \in Inputs |-> IF i \in Taken THEN reads[i] - 1 ELSE reads[i]]
  /\ run' = [run EXCEPT ![cur] = "none"] /\ ended' = [ended EXCEPT ![cur] = "failed"]
  /\ UNCHANGED <<life, cur, gen, released, lifted, reached, allow, numbers, wakes, with, answered,
                 sess, base, handed, copy, calls, still, broken>>

\* The next session of the variant that opens it in a commit of its own.
OpenNext ==
  /\ ~Holds("changeover-in-one") /\ sess[cur] = "closed"
  /\ sess' = [sess EXCEPT ![cur + 1] = "open"] /\ cur' = cur + 1
  /\ UNCHANGED <<life, gen, released, lifted, reached, allow, awaits, numbers, input, base, run, handed,
                 ended, copy, calls, still, broken>>

--------------------------------------------------------------------------------
(* What a person stops. *)

StopRun ==
  LET handing == run[cur] = "handing"
      again == handing /\ ~Holds("quiet-after-stop")
      gone == Of(Taken \cup named)
  IN
  /\ Allowed("stop") /\ life = "open" /\ run[cur] # "none"
  /\ inbox' = IF again THEN [Move(gone, "cancelled") EXCEPT ![GoOn(cur + 1)] = "waiting"]
              ELSE Move(gone, "cancelled")
  /\ named' = {}
  /\ still' = ~Waking(Waiting \ named)
  /\ call' = Cut(cur)
  /\ IF handing THEN Changeover("cancelled")
     ELSE /\ run' = [run EXCEPT ![cur] = "none"] /\ ended' = [ended EXCEPT ![cur] = "cancelled"]
          /\ UNCHANGED <<sess, base, copy, cur>>
  /\ UNCHANGED <<life, gen, released, lifted, reached, allow, awaits, numbers, wakes, with, reads, answered,
                 handed, callAt, told, stopped, withdrawn, acted, broken>>

\* The person stops the work they see going on, and the changeover has just gone past them.
StopInTheGap ==
  /\ Allowed("stop") /\ life = "open" /\ run[cur] = "none" /\ cur > 1 /\ GoOn(cur) \in Waiting
  /\ inbox' = IF Holds("stop-reaches-the-gap") THEN Move(Of({GoOn(cur)}), "cancelled") ELSE inbox
  /\ still' = ~Waking(Waiting \ {GoOn(cur)})
  /\ UNCHANGED <<thread, named, wakes, with, reads, answered, session, calls, broken>>

Archive ==
  /\ Allowed("archive") /\ life = "open"
  /\ life' = "archived" /\ awaits' = FALSE
  /\ inbox' = Move({i \in Inputs : inbox[i] \in {"waiting", "taken", "carried"}}, "cancelled")
  /\ named' = {}
  /\ call' = Cut(cur)
  /\ withdrawn' = [c \in Calls |->
       \/ withdrawn[c]
       \/ c \in Back /\ (Holds("archive-asks-every-call") \/ callAt[c].s = cur)]
  /\ IF run[cur] = "handing" THEN Changeover("cancelled")
     ELSE /\ run' = [run EXCEPT ![cur] = "none"]
          /\ ended' = IF run[cur] = "none" THEN ended ELSE [ended EXCEPT ![cur] = "cancelled"]
          /\ UNCHANGED <<sess, base, copy, cur>>
  /\ UNCHANGED <<gen, released, lifted, reached, allow, numbers, wakes, with, reads, answered, handed,
                 callAt, told, stopped, acted, still, broken>>

Unarchive ==
  /\ Allowed("unarchive") /\ life = "archived" /\ gen < 2
  /\ life' = "open" /\ gen' = gen + 1
  /\ UNCHANGED <<cur, released, lifted, reached, allow, awaits, numbers, input, session, calls, still, broken>>

\* The scope of a generation goes once the thread no longer holds it and its calls have ended.
Release(g) ==
  /\ g \notin released
  /\ g < gen \/ (g = gen /\ life = "archived")
  /\ \A c \in Calls :
       callAt[c].g = g /\ (Holds("release-waits-for-all") \/ callAt[c].s = cur) =>
         call[c] \notin {"front", "back"} \cup (IF Holds("release-waits-for-cut") THEN {"cut"} ELSE {})
  /\ released' = released \cup {g}
  /\ UNCHANGED <<life, cur, gen, lifted, reached, allow, awaits, numbers, input, session, calls, still, broken>>

--------------------------------------------------------------------------------
(* Calls. The session a call was bound in records it to its end, open or closed. *)

Begin(c) ==
  /\ run[cur] = "going" /\ call[c] = "idle"
  /\ call' = [call EXCEPT ![c] = "front"]
  /\ callAt' = [callAt EXCEPT ![c] = [s |-> cur, g |-> gen]]
  /\ UNCHANGED <<thread, input, session, told, stopped, withdrawn, acted, still, broken>>

ToBackground(c) ==
  /\ call[c] = "front" /\ run[callAt[c].s] = "going"
  /\ call' = [call EXCEPT ![c] = "back"]
  /\ numbers' = [numbers EXCEPT ![c] = 1 + Cardinality(
       {d \in Calls : numbers[d] > 0 /\ (Holds("number-by-thread") \/ callAt[d].s = callAt[c].s)})]
  /\ UNCHANGED <<life, cur, gen, released, lifted, reached, allow, awaits, input, session, callAt, told,
                 stopped, withdrawn, acted, still, broken>>

\* An awaited call ends, and the Run that awaits it takes the result in; or a dropped one ends.
EndFront(c) ==
  /\ call[c] \in {"front", "cut"}
  /\ call' = [call EXCEPT ![c] = "done"]
  /\ broken' = broken \cup (IF call[c] = "front" /\ run[callAt[c].s] = "none" THEN {"nobody waits"} ELSE {})
  /\ UNCHANGED <<thread, input, session, callAt, told, stopped, withdrawn, acted, still>>

EndBack(c) ==
  LET out == Outcome(c)
      heard == /\ life = "open" /\ ~withdrawn[c]
               /\ Holds("closed-takes-outcomes") \/ sess[callAt[c].s] # "closed"
      wake == ~(stopped[c] /\ Holds("stopped-is-quiet"))
  IN
  /\ call[c] = "back"
  /\ call' = [call EXCEPT ![c] = "done"]
  /\ IF ~Holds("settle-with-input") THEN UNCHANGED <<told, inbox, wakes, still>>
     ELSE IF heard
     THEN /\ told' = [told EXCEPT ![c] = "input"]
          /\ inbox' = [inbox EXCEPT ![out] = "waiting"]
          /\ wakes' = [wakes EXCEPT ![out] = wake]
          /\ still' = (still /\ ~wake)
     ELSE told' = [told EXCEPT ![c] = "kept"] /\ UNCHANGED <<inbox, wakes, still>>
  /\ UNCHANGED <<thread, named, with, reads, answered, session, callAt, stopped, withdrawn, acted, broken>>

StopCall(c) ==
  /\ Allowed("stop call") /\ life = "open" /\ call[c] = "back" /\ ~stopped[c]
  /\ stopped' = [stopped EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<thread, input, session, call, callAt, told, withdrawn, acted, still, broken>>

\* A program in the background does one more thing, when the judgement of it lets it.
ActFromBack(c) ==
  LET now == allow /\ life = "open"
      judged == IF Holds("judge-by-thread") \/ sess[callAt[c].s] # "closed" THEN now ELSE copy[callAt[c].s]
  IN
  /\ Allowed("act") /\ call[c] = "back" /\ judged
  /\ Holds("withdrawn-is-silent") => ~withdrawn[c]
  /\ acted' = acted \cup {[allow |-> allow, life |-> life, withdrawn |-> withdrawn[c]]}
  /\ UNCHANGED <<thread, input, session, call, callAt, told, stopped, withdrawn, still, broken>>

--------------------------------------------------------------------------------
Course ==
  \/ \E s \in Sessions : StartRun(s)
  \/ \E i \in Inputs : Take(i)
  \/ Complete \/ EndHandedOff(FALSE) \/ OpenNext

Next ==
  \/ Course
  \/ \E x \in Said : Accept(x) \/ TakeBack(x)
  \/ Lift \/ Unlift \/ Revoke \/ Fail(TRUE) \/ Fail(FALSE) \/ HandOff \/ EndHandedOff(TRUE) \/ FailHandedOff
  \/ StopRun \/ StopInTheGap \/ Archive \/ Unarchive
  \/ \E g \in Generations : Release(g)
  \/ \E c \in Calls : Begin(c) \/ ToBackground(c) \/ EndFront(c) \/ EndBack(c) \/ StopCall(c) \/ ActFromBack(c)

Spec == Init /\ [][Next]_vars

\* What the liveness properties assume: the course goes on, an awaited or dropped call ends, a release
\* is tried again, and a background call ends once it has been withdrawn. One left alone may run forever.
FairSpec ==
  /\ Spec /\ WF_vars(Course) /\ WF_vars(Complete) /\ WF_vars(EndHandedOff(FALSE))
  /\ \A i \in Inputs : WF_vars(Take(i))
  /\ \A c \in Calls : WF_vars(EndFront(c)) /\ WF_vars(withdrawn[c] /\ EndBack(c))
  /\ \A g \in Generations : WF_vars(Release(g))

--------------------------------------------------------------------------------
TypeOK ==
  /\ life \in {"open", "archived"} /\ cur \in Sessions /\ gen \in Generations
  /\ released \subseteq Generations /\ named \subseteq Inputs
  /\ inbox \in [Inputs -> {"unborn", "waiting", "taken", "carried", "answered", "cancelled"}]
  /\ sess \in [Sessions -> {"none", "open", "closed"}]
  /\ run \in [Sessions -> {"none", "going", "handing"}]
  /\ ended \in [Sessions -> {"none", "completed", "failed", "cancelled", "handed-off"}]
  /\ call \in [Calls -> {"idle", "front", "back", "cut", "done"}]
  /\ told \in [Calls -> {"none", "input", "kept"}]

\* At every moment the thread is at exactly one open session.
OneCurrent == \A s \in Sessions : sess[s] = "open" <=> s = cur
\* Only that session has a Run; a closed one never starts another.
OneRunner == \A s \in Sessions : run[s] # "none" => s = cur /\ sess[s] = "open"
\* No session works without knowing what went before it.
KnowsTheWork == \A s \in Sessions : run[s] # "none" => base[s]
\* An input is taken at most once, unless a failure gave it back.
TakenOnce == \A i \in Inputs : reads[i] <= 1
\* What is carried is with an input that still goes on, and was taken once.
NothingStranded == \A i \in Inputs :
  inbox[i] = "carried" => inbox[GoOn(with[i])] \in {"waiting", "taken"} /\ reads[i] = 1
\* Only an input that was taken is answered, and only by a Run that completed.
AnsweredByAnEnd == \A i \in Inputs : inbox[i] = "answered" => answered[i] = "completed" /\ reads[i] = 1
\* A Run that adopted the baton ends handed off or cancelled.
HandedOffEndsSo == \A s \in Sessions :
  handed[s] /\ run[s] = "none" => ended[s] \in {"handed-off", "cancelled"}
\* An archived thread is still.
ArchivedIsStill == life = "archived" => Waiting \cup Taken = {} /\ \A s \in Sessions : run[s] = "none"
\* An outcome becomes an input in the commit that settles it, or is kept because the thread was archived.
OutcomeIsTold == \A c \in Calls : call[c] = "done" /\ numbers[c] > 0 => told[c] # "none"
KeptOnlyWhenArchived == \A c \in Calls : told[c] = "kept" => withdrawn[c]
StoppedIsQuiet == \A c \in Calls : stopped[c] /\ told[c] = "input" => ~wakes[Outcome(c)]
NumbersDiffer == \A c, d \in Calls : c # d /\ numbers[c] > 0 => numbers[c] # numbers[d]
ArchiveAsksAll == life = "archived" => \A c \in Back : withdrawn[c]
ReleasedIsIdle == \A c \in Calls : call[c] \in {"front", "back", "cut"} => callAt[c].g \notin released
NobodyWaits == "nobody waits" \notin broken
AStopIsAStop == "restarted" \notin broken
\* While the limit holds, the thread is within it or no further than it was when the limit came back.
WithinTheLimit == lifted \/ cur <= Limit + 1 \/ cur <= reached
JudgedNow == \A a \in acted : a.allow /\ a.life = "open" /\ ~a.withdrawn

EventuallySettled == \A x \in Said :
  (inbox[SaidIn(x)] \in {"waiting", "taken", "carried"}) ~>
    (inbox[SaidIn(x)] \in {"answered", "cancelled"} \/ awaits)
EventuallyReleased == (life = "archived") ~> (life = "open" \/ gen \in released)
=============================================================================
