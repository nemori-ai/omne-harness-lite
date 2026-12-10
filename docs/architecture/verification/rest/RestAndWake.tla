---------------------------- MODULE RestAndWake ----------------------------
(* A periodic source: a loop that looks for work its own domain saved, does it,
   and looks again. The rules it keeps are those of 「歇下的共同契约」:
     - a round that found no work and owes none ends at rest: no next period;
     - it wakes on its start, on the wake after a commit that may have made
       work, and at the instant the next piece of work is due;
     - a wake is only a wake: it may arrive while a round runs, and then the
       round is done once more; one lost with the process is made up by the
       round at the start;
     - work that failed stays owed and is tried again after a wait.
   `made` counts the pieces of work saved, `done` the ones served: there is
   work while done < made. Each Bad* constant breaks one rule. *)
EXTENDS Naturals
CONSTANTS MaxMade, MaxCrashes, MaxFails,
          BadWakeLostAtRest,   \* a wake that finds the source at rest starts nothing
          BadWakeDroppedInRound, \* a wake that arrives while a round runs is forgotten
          BadRestWhileDueLater, \* a round rests though something it saw is due later, and sets no timer
          BadRestWhileOwed,    \* a round whose work failed rests instead of waiting to try again
          BadNeverRests        \* every round sets the next period

VARIABLES made, done,
          later,   \* a piece of work is saved that is due at an instant not yet come
          phase,   \* "down", "running", "waiting" (a period or a timer is set), "resting"
          seen,    \* how much of `made` the round under way read
          sawLater,\* the round under way read that something is due later
          failed,  \* the round under way tried its work and failed
          again,   \* a wake arrived while the round ran
          wakes,   \* commits whose wake is not delivered yet
          crashes, fails
vars == <<made, done, later, phase, seen, sawLater, failed, again, wakes, crashes, fails>>

Init == /\ made = 0 /\ done = 0 /\ later \in BOOLEAN /\ phase = "down" /\ seen = 0
        /\ sawLater = FALSE /\ failed = FALSE /\ again = FALSE /\ wakes = 0
        /\ crashes = 0 /\ fails = 0

Read == /\ seen' = made /\ sawLater' = later /\ failed' = FALSE /\ again' = FALSE

\* The start: the first round is the authority, it needs no wake and no timer.
Start == /\ phase = "down" /\ phase' = "running" /\ Read
         /\ UNCHANGED <<made, done, later, wakes, crashes, fails>>

\* A commit of the domain saves a piece of work; its wake follows as a step of its own.
Produce == /\ made < MaxMade /\ made' = made + 1 /\ wakes' = wakes + 1
           /\ UNCHANGED <<done, later, phase, seen, sawLater, failed, again, crashes, fails>>

Wake == /\ wakes > 0 /\ wakes' = wakes - 1
        /\ CASE phase = "resting" /\ ~BadWakeLostAtRest -> phase' = "running" /\ Read
             [] phase = "waiting" -> phase' = "running" /\ Read
             [] phase = "running" /\ ~BadWakeDroppedInRound ->
                  again' = TRUE /\ UNCHANGED <<phase, seen, sawLater, failed>>
             [] OTHER -> UNCHANGED <<phase, seen, sawLater, failed, again>>
        /\ UNCHANGED <<made, done, later, crashes, fails>>

\* The instant comes: what was due later is work now. No commit, so no wake: only a timer knows.
Comes == /\ later /\ later' = FALSE /\ made' = made + 1
         /\ UNCHANGED <<done, phase, seen, sawLater, failed, again, wakes, crashes, fails>>

Serve == /\ phase = "running" /\ done < seen /\ ~failed
         /\ \/ done' = seen /\ UNCHANGED <<failed, fails>>
            \/ fails < MaxFails /\ failed' = TRUE /\ fails' = fails + 1 /\ UNCHANGED done
         /\ UNCHANGED <<made, later, phase, seen, sawLater, again, wakes, crashes>>

Owes == failed /\ ~BadRestWhileOwed
Timed == sawLater /\ ~BadRestWhileDueLater
End == /\ phase = "running" /\ (done = seen \/ failed)
       /\ IF again THEN Read /\ UNCHANGED phase
          ELSE /\ phase' = IF Owes \/ Timed \/ BadNeverRests THEN "waiting" ELSE "resting"
               /\ UNCHANGED <<seen, sawLater, failed, again>>
       /\ UNCHANGED <<made, done, later, wakes, crashes, fails>>

\* The period after owed work, the retry wait, or the timer of the due instant.
Fire == /\ phase = "waiting" /\ (~later \/ Owes \/ BadNeverRests) /\ phase' = "running" /\ Read
        /\ UNCHANGED <<made, done, later, wakes, crashes, fails>>

Crash == /\ phase # "down" /\ crashes < MaxCrashes /\ crashes' = crashes + 1
         /\ phase' = "down" /\ wakes' = 0 /\ again' = FALSE /\ failed' = FALSE
         /\ UNCHANGED <<made, done, later, seen, sawLater, fails>>

Next == Start \/ Produce \/ Wake \/ Comes \/ Serve \/ End \/ Fire \/ Crash
Spec == Init /\ [][Next]_vars
        /\ WF_vars(Start) /\ WF_vars(Wake) /\ WF_vars(Comes) /\ WF_vars(Serve)
        /\ WF_vars(End) /\ WF_vars(Fire)

TypeOK == /\ phase \in {"down", "running", "waiting", "resting"} /\ done <= made /\ seen <= made
\* Every piece of work saved is served.
AllServed == <>[](done = made /\ ~later)
\* With nothing left to do the source ends at rest: it sets no further period.
EndsAtRest == <>[](phase = "resting")

NeverRests == phase # "resting"
NeverAgain == ~again
=============================================================================
