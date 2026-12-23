------------------------ MODULE AttachedWorkspaces ------------------------
(* A session has one workspace and a second one is attached. The bundle that holds both is written *)
(* in the store of the bundles, what the session selects in the log of the session: two commits,   *)
(* and omne may stop between any two of them. The store of the bundles is on disk when it answers. *)
(* The log of the session is not: it is put on disk before anything leaves (the gate), and a stop, *)
(* be it a kill or a power cut, takes away what came after the last gate.                          *)
(* A person may switch to something else meanwhile. Before a step the session works out where it   *)
(* is, commits that, and tells the agent; a call keeps the place it was accepted in.               *)
EXTENDS Naturals
CONSTANTS
  BundleFirst,  \* TRUE: the bundle is there before the session selects it
  Todo,         \* TRUE: the bundle is written together with a note of what is still to be done
  SameKey,      \* TRUE: asking again is known by the key of the first time
  GateAnswer,   \* TRUE: the session passes the gate before it answers the store of the bundles
  GateRelease,  \* TRUE: that nobody uses a bundle any more is said only after the gate
  Retell,       \* TRUE: after a stop, what the agent was told last is not taken for granted
  Pinned,       \* TRUE: a call keeps the place it was accepted in
  Switches, MaxCrash
VARIABLES
  bundle,   \* store of the bundles, on disk: "none", "there", "gone"
  todo,     \* the same store: "none", "open"
  log,      \* log of the session as it stands: [sel, key, place, told, call]
  disk,     \* what of it is on disk
  asIf,     \* what the agent had been told when it made the call under way
  runsIn,   \* where that call really works
  answered, \* what the person was answered: "none", "yes", "no"
  reply,    \* in memory: the answer on its way back
  sure,     \* in memory: the session knows how far the agent was told
  step,     \* in memory: "idle", "placed", "run"
  up, switches, crash
vars == <<bundle, todo, log, disk, asIf, runsIn, answered, reply, sure, step, up, switches, crash>>
First == [sel |-> "one", key |-> "none", place |-> "one", told |-> "one", call |-> "none"]
Init ==
  /\ bundle = "none" /\ todo = "none" /\ log = First /\ disk = First
  /\ asIf = "none" /\ runsIn = "none" /\ answered = "none" /\ reply = "none" /\ sure = TRUE /\ step = "idle"
  /\ up = TRUE /\ switches = 0 /\ crash = 0

Attach ==
  /\ up /\ bundle = "none" /\ log.key = "none" /\ log.sel = "one"
  /\ IF BundleFirst
     THEN bundle' = "there" /\ todo' = (IF Todo THEN "open" ELSE "none") /\ UNCHANGED <<log, disk>>
     ELSE log' = [log EXCEPT !.sel = "both", !.key = "yes"] /\ disk' = log' /\ UNCHANGED <<bundle, todo>>
  /\ UNCHANGED <<asIf, runsIn, answered, reply, sure, step, up, switches, crash>>

(* The session is asked to select the bundle, if it still selects what was seen. *)
Ask ==
  /\ up /\ todo = "open" /\ reply = "none"
  /\ LET known == SameKey /\ log.key # "none"
         ans == IF known THEN log.key ELSE IF log.sel = "one" THEN "yes" ELSE "no" IN
     /\ log' = [log EXCEPT !.key = ans, !.sel = IF ~known /\ ans = "yes" THEN "both" ELSE @]
     /\ disk' = (IF GateAnswer THEN log' ELSE disk)
     /\ reply' \in {ans, "lost"}
  /\ UNCHANGED <<bundle, todo, asIf, runsIn, answered, sure, step, up, switches, crash>>
Hear ==
  /\ up /\ reply # "none" /\ reply' = "none"
  /\ IF reply = "lost" THEN UNCHANGED <<bundle, todo, answered>>
     ELSE todo' = "none" /\ answered' = reply /\ bundle' = (IF reply = "yes" THEN "there" ELSE "gone")
  /\ UNCHANGED <<log, disk, asIf, runsIn, sure, step, up, switches, crash>>
(* Nobody uses it any more: the session says so, and what it says has passed the gate. *)
Release ==
  /\ up /\ Todo /\ bundle = "there" /\ todo = "none" /\ log.sel # "both" /\ (GateRelease => disk.sel # "both") /\ bundle' = "gone"
  /\ UNCHANGED <<todo, log, disk, asIf, runsIn, answered, reply, sure, step, up, switches, crash>>

Switch ==
  /\ up /\ switches < Switches /\ log.sel # "other" /\ switches' = switches + 1
  /\ log' = [log EXCEPT !.sel = "other"]
  /\ UNCHANGED <<disk, bundle, todo, asIf, runsIn, answered, reply, sure, step, up, crash>>

(* The one place where the place of a session changes: before a step. *)
Place ==
  /\ up /\ step = "idle" /\ step' = "placed" /\ log' = [log EXCEPT !.place = log.sel]
  /\ UNCHANGED <<bundle, todo, disk, asIf, runsIn, answered, reply, sure, up, switches, crash>>
(* Told, and through the gate: the request to the model leaves. *)
Tell ==
  /\ up /\ step = "placed" /\ step' = "run" /\ sure' = TRUE
  /\ log' = [log EXCEPT !.told = IF @ # log.place /\ (sure \/ Retell) THEN log.place ELSE @]
  /\ disk' = log'
  /\ UNCHANGED <<bundle, todo, asIf, runsIn, answered, reply, up, switches, crash>>
Call ==
  /\ up /\ step = "run" /\ log.call = "none" /\ step' = "idle"
  /\ log' = [log EXCEPT !.call = log.place] /\ disk' = log' /\ asIf' = log.told /\ runsIn' = log.place
  /\ UNCHANGED <<bundle, todo, answered, reply, sure, up, switches, crash>>
(* What is still under way goes on, in the place it was accepted in. *)
GoOn ==
  /\ up /\ log.call # "none" /\ runsIn' = (IF Pinned THEN log.call ELSE log.place)
  /\ UNCHANGED <<bundle, todo, log, disk, asIf, answered, reply, sure, step, up, switches, crash>>
Return ==
  /\ up /\ log.call # "none" /\ log' = [log EXCEPT !.call = "none"] /\ disk' = log' /\ asIf' = "none" /\ runsIn' = "none"
  /\ UNCHANGED <<bundle, todo, answered, reply, sure, step, up, switches, crash>>

Stop ==
  /\ up /\ crash < MaxCrash /\ crash' = crash + 1 /\ up' = FALSE
  /\ log' = disk /\ reply' = "none" /\ sure' = FALSE /\ step' = "idle"
  /\ UNCHANGED <<bundle, todo, disk, asIf, runsIn, answered, switches>>
Start ==
  /\ ~up /\ up' = TRUE
  /\ UNCHANGED <<bundle, todo, log, disk, asIf, runsIn, answered, reply, sure, step, switches, crash>>

(* Anything else that leaves omne takes the log through the gate as it stands, at any moment. *)
Gate ==
  /\ up /\ disk # log /\ disk' = log
  /\ UNCHANGED <<bundle, todo, log, asIf, runsIn, answered, reply, sure, step, up, switches, crash>>

Next == Gate \/ Attach \/ Ask \/ Hear \/ Release \/ Switch \/ Place \/ Tell \/ Call \/ GoOn \/ Return \/ Stop \/ Start
Fair == /\ WF_vars(Start) /\ WF_vars(Hear) /\ WF_vars(Release) /\ WF_vars(Place) /\ WF_vars(Tell)
        /\ WF_vars(Call) /\ WF_vars(Return) /\ WF_vars(Ask)
        /\ SF_vars(Ask /\ reply' # "lost")
Spec == Init /\ [][Next]_vars /\ Fair

(* What a session selects is there. *)
NothingDangles == log.sel = "both" => bundle = "there"
(* What the person was answered holds after any stop: it stays until somebody switches. *)
AnswerHolds == (answered = "yes" /\ switches = 0) => log.sel = "both"
(* A call works where the agent was told it would. *)
CallsWhereTold == log.call # "none" => (asIf = log.call /\ runsIn = log.call)
(* The attaching ends one way or the other, with nothing left that nobody uses. *)
Ends == (todo = "open") ~> (todo = "none")
NoLeftOver == [](bundle = "there" /\ log.sel # "both" => <>(bundle = "gone" \/ log.sel = "both"))
(* Once nobody switches any more, the agent is told where the session really is. *)
CatchesUp == <>[](log.told = log.sel)
NeverAttached == ~(answered = "yes" /\ log.told = "both" /\ crash > 0)
NeverGivenUp == ~(answered = "no" /\ bundle = "gone")
=============================================================================
