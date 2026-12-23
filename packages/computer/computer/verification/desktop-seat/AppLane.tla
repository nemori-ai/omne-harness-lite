---------------------------- MODULE AppLane ----------------------------
(* Two agents, each with its own window in ONE application process, and the person who may walk into that
   application at any moment. An agent types several keys in a turn. A key lands in the key window of the
   moment the application consumes it. Keys are the main way to write. *)
EXTENDS Naturals, Sequences
CONSTANTS LaneByApp, (* the application is what an agent occupies; otherwise only its own window *)
          Verify,    (* read the person and the key window again just before each key *)
          Drain,     (* hand the lane on only when nothing is on the wire and nothing is pressed *)
          Pace,      (* send the next key only when the last one was seen to be consumed *)
          Heal,      (* a successor of a fallen helper lifts what was left pressed *)
          Keys, MaxTurns, MaxFalls, MaxVisits
Agents == {"a", "b"}
VARIABLES lane, left, key, person, wire, pressed, helper, turns, falls, visits, wrong, leak, rude
vars == <<lane, left, key, person, wire, pressed, helper, turns, falls, visits, wrong, leak, rude>>
Init == /\ lane = {} /\ left = [g \in Agents |-> 0] /\ key = "none" /\ person = FALSE /\ wire = <<>>
        /\ pressed = {} /\ helper = TRUE /\ turns = 0 /\ falls = 0 /\ visits = 0
        /\ wrong = FALSE /\ leak = 0 /\ rude = FALSE
Acquire(g) == /\ helper /\ g \notin lane /\ turns < MaxTurns /\ ~person
              /\ LaneByApp => lane = {}
              /\ Drain => (wire = <<>> /\ pressed = {})
              /\ lane' = lane \cup {g} /\ left' = [left EXCEPT ![g] = Keys] /\ key' = g /\ turns' = turns + 1
              /\ UNCHANGED <<person, wire, pressed, helper, falls, visits, wrong, leak, rude>>
GiveUp(g) == /\ helper /\ g \in lane /\ g \notin pressed /\ (left[g] = 0 \/ person \/ key # g)
             /\ lane' = lane \ {g} /\ left' = [left EXCEPT ![g] = 0]
             /\ UNCHANGED <<key, person, wire, pressed, helper, turns, falls, visits, wrong, leak, rude>>
Press(g) == /\ helper /\ g \in lane /\ g \notin pressed /\ left[g] > 0
            /\ Verify => (~person /\ key = g)
            /\ Pace => wire = <<>>
            /\ Len(wire) < 3
            /\ wire' = Append(wire, g) /\ pressed' = pressed \cup {g} /\ left' = [left EXCEPT ![g] = @ - 1]
            /\ rude' = (rude \/ person)
            /\ UNCHANGED <<lane, key, person, helper, turns, falls, visits, wrong, leak>>
(* a fresh helper does not know what its predecessor pressed: only the note tells it, which is Heal *)
Lift(g) == /\ helper /\ g \in lane /\ g \in pressed /\ pressed' = pressed \ {g}
           /\ UNCHANGED <<lane, left, key, person, wire, helper, turns, falls, visits, wrong, leak, rude>>
Consume == /\ wire # <<>> /\ wire' = Tail(wire)
           /\ wrong' = (wrong \/ key \in (Agents \ {Head(wire)}))
           /\ leak' = IF key = "person" THEN leak + 1 ELSE leak
           /\ UNCHANGED <<lane, left, key, person, pressed, helper, turns, falls, visits, rude>>
PersonIn == /\ ~person /\ visits < MaxVisits /\ person' = TRUE /\ key' = "person" /\ visits' = visits + 1 /\ leak' = 0
            /\ UNCHANGED <<lane, left, wire, pressed, helper, turns, falls, wrong, rude>>
PersonOut == /\ person /\ person' = FALSE
             /\ UNCHANGED <<lane, left, key, wire, pressed, helper, turns, falls, visits, wrong, leak, rude>>
Fall == /\ helper /\ falls < MaxFalls /\ falls' = falls + 1 /\ helper' = FALSE
        /\ lane' = {} /\ left' = [g \in Agents |-> 0]
        /\ UNCHANGED <<key, person, wire, pressed, turns, visits, wrong, leak, rude>>
Restart == /\ ~helper /\ helper' = TRUE /\ pressed' = IF Heal THEN {} ELSE pressed
           /\ UNCHANGED <<lane, left, key, person, wire, turns, falls, visits, wrong, leak, rude>>
Next == \/ \E g \in Agents : Acquire(g) \/ GiveUp(g) \/ Press(g) \/ Lift(g)
        \/ Consume \/ PersonIn \/ PersonOut \/ Fall \/ Restart
Spec == Init /\ [][Next]_vars /\ WF_vars(Consume) /\ WF_vars(Restart)
        /\ \A g \in Agents : WF_vars(Lift(g)) /\ WF_vars(GiveUp(g))
RightWindow == ~wrong
NotWhilePerson == ~rude
NoTurnIsCutByAnAgent == \A g \in lane : left[g] > 0 => key \notin (Agents \ {g})
AtMostOneKeyReachesThePerson == leak <= 1
NoKeyReachesThePerson == leak = 0
Lifts == []<>(pressed = {})
=============================================================================
