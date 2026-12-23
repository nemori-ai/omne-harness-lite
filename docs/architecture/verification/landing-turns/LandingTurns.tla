--------------------------- MODULE LandingTurns ---------------------------
(* Who may land next. Lines of work land in one source, one at a time. A landing of one line may  *)
(* touch what another line changed; that line is then sent back to its agent once it asks. Short  *)
(* lines come back for ever. The question: does a long line get in at all, does everybody go on   *)
(* when an agent dies while it holds the place, and does nobody send back for ever.               *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Lines, Long,  \* Long: the lines whose landing never touches others and which others always touch
  Turns,        \* TRUE: the line that asked first, and is ready, goes first
  HoldAfter,    \* sent back this many times, a line keeps the place while it settles; 0: never
  Expires,      \* TRUE: a place kept by an agent that died is given back
  SlowToo,      \* TRUE: so is a place kept too long by an agent that is alive but slow
  GiveUpAfter,  \* sent back this many times in all, a line ends its round and says so; 0: never
  Bad,          \* lines whose work never passes the check
  Mortal        \* lines whose agent may die
VARIABLES phase, stale, back, ticket, place, dead
vars == <<phase, stale, back, ticket, place, dead>>
None == "none"
Init ==
  /\ phase = [l \in Lines |-> "work"] /\ stale = [l \in Lines |-> FALSE] /\ back = [l \in Lines |-> 0]
  /\ ticket = [l \in Lines |-> 0] /\ place = None /\ dead = {}
Alive(l) == l \notin dead
Waiting == {l \in Lines : ticket[l] > 0}
Next1(l) == Cardinality(Waiting) + 1
(* The number is kept until the line has landed or given up. *)
Leave(l) == [k \in Lines |-> IF k = l THEN 0 ELSE IF ticket[k] > ticket[l] THEN ticket[k] - 1 ELSE ticket[k]]
Ask(l) ==
  /\ Alive(l) /\ phase[l] = "work" /\ phase' = [phase EXCEPT ![l] = "ready"]
  /\ ticket' = [ticket EXCEPT ![l] = Next1(l)] /\ UNCHANGED <<stale, back, place, dead>>
First(l) == \A k \in Lines : (phase[k] = "ready" /\ Alive(k)) => ticket[l] <= ticket[k]
Take(l) ==
  /\ place = None /\ Alive(l) /\ phase[l] = "ready" /\ (Turns => First(l))
  /\ place' = l /\ phase' = [phase EXCEPT ![l] = "in"] /\ UNCHANGED <<stale, back, ticket, dead>>
(* Taken in, merged and checked: written, or sent back. *)
Land(l) ==
  /\ place = l /\ phase[l] = "in" /\ Alive(l) /\ ~stale[l] /\ l \notin Bad
  /\ phase' = [phase EXCEPT ![l] = "work"] /\ back' = [back EXCEPT ![l] = 0]
  /\ ticket' = Leave(l) /\ place' = None
  /\ stale' = [k \in Lines |-> stale[k] \/ (k # l /\ k \in Long /\ phase[k] # "work")]
  /\ UNCHANGED dead
SendBack(l) ==
  /\ place = l /\ phase[l] = "in" /\ Alive(l) /\ (stale[l] \/ l \in Bad)
  /\ stale' = [stale EXCEPT ![l] = FALSE]
  /\ IF GiveUpAfter > 0 /\ back[l] + 1 >= GiveUpAfter
     THEN /\ phase' = [phase EXCEPT ![l] = "work"] /\ back' = [back EXCEPT ![l] = 0]
          /\ ticket' = Leave(l) /\ place' = None
     ELSE /\ phase' = [phase EXCEPT ![l] = "rework"] /\ back' = [back EXCEPT ![l] = IF @ < 6 THEN @ + 1 ELSE @]
          /\ place' = IF HoldAfter > 0 /\ back[l] + 1 >= HoldAfter THEN l ELSE None
          /\ UNCHANGED ticket
  /\ UNCHANGED dead
Settled(l) ==
  /\ Alive(l) /\ phase[l] = "rework"
  /\ phase' = [phase EXCEPT ![l] = IF place = l THEN "in" ELSE "ready"]
  /\ UNCHANGED <<stale, back, ticket, place, dead>>
Die(l) == /\ l \in Mortal /\ Alive(l) /\ dead' = dead \cup {l} /\ UNCHANGED <<phase, stale, back, ticket, place>>
Expire ==
  /\ Expires /\ place # None /\ place \in dead
  /\ place' = None /\ ticket' = Leave(place) /\ phase' = [phase EXCEPT ![place] = "work"]
  /\ UNCHANGED <<stale, back, dead>>
(* Time is up while the agent is still settling: it goes on, and asks again at its old number. *)
RunOut ==
  /\ SlowToo /\ place # None /\ Alive(place) /\ phase[place] = "rework"
  /\ place' = None /\ UNCHANGED <<phase, stale, back, ticket, dead>>
Next == RunOut \/ Expire \/ \E l \in Lines : Ask(l) \/ Take(l) \/ Land(l) \/ SendBack(l) \/ Settled(l) \/ Die(l)
(* An agent that is alive goes on, and a place that is free is handed out. *)
Fair == /\ WF_vars(Expire)
        /\ \A l \in Lines : WF_vars(Ask(l)) /\ WF_vars(Land(l)) /\ WF_vars(SendBack(l)) /\ WF_vars(Settled(l))
        /\ \A l \in Lines : WF_vars(Take(l))
Spec == Init /\ [][Next]_vars /\ Fair
OneAtATime == place = None \/ phase[place] \in {"in", "rework"}
Lands(l) == phase[l] = "in" /\ place = l /\ ~stale[l] /\ l \notin Bad
(* A living line that asks gets in. *)
EveryoneLands == \A l \in Lines \ Bad : (phase[l] = "ready") ~> (Lands(l) \/ ~Alive(l))
(* A line whose work never passes ends its round; it does not go round for ever. *)
EveryoneEnds == \A l \in Lines : (phase[l] = "ready") ~> (phase[l] = "work" \/ ~Alive(l))
=============================================================================
