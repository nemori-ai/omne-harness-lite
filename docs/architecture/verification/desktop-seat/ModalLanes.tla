--------------------------- MODULE ModalLanes ---------------------------
(* Two applications, two agents. A batch occupies one application. When a batch leaves its application behind an
   application-wide dialog, the lane stays with the agent that caused it, also while its model is thinking. *)
EXTENDS Naturals
CONSTANTS StayWithModal, (* an agent that left a dialog open may only ask for that application *)
          NoWaitWhileKeeping, (* an agent that left a dialog open takes another application when it is free, and never waits for one *)
          ModalLimit,    (* a lane kept for a dialog ends at a limit, whatever its agent does *)
          MaxBatches
Agents == {"a", "b"}
Apps == {"x", "y"}
VARIABLES lane, dialog, asks, batches
vars == <<lane, dialog, asks, batches>>
Init == /\ lane = [p \in Apps |-> "none"] /\ dialog = [p \in Apps |-> FALSE]
        /\ asks = [g \in Agents |-> "none"] /\ batches = 0
Keeps(g) == {p \in Apps : lane[p] = g /\ dialog[p]}
Working(g) == {p \in Apps : lane[p] = g /\ ~dialog[p]}
Ask(g, p) == /\ asks[g] = "none" /\ Working(g) = {} /\ batches < MaxBatches
             /\ StayWithModal => (Keeps(g) = {} \/ p \in Keeps(g))
             /\ batches' = batches + 1 /\ UNCHANGED dialog
             /\ IF NoWaitWhileKeeping /\ Keeps(g) # {} /\ p \notin Keeps(g)
                  THEN lane[p] = "none" /\ lane' = [lane EXCEPT ![p] = g] /\ UNCHANGED asks
                  ELSE asks' = [asks EXCEPT ![g] = p] /\ UNCHANGED lane
(* its own dialog is met by its own next batch *)
Grant(g, p) == /\ asks[g] = p /\ (lane[p] = "none" \/ (lane[p] = g /\ dialog[p]))
               /\ lane' = [lane EXCEPT ![p] = g] /\ dialog' = [dialog EXCEPT ![p] = FALSE]
               /\ asks' = [asks EXCEPT ![g] = "none"] /\ UNCHANGED batches
Finish(g, p) == /\ lane[p] = g /\ ~dialog[p]
                /\ \/ (lane' = [lane EXCEPT ![p] = "none"] /\ UNCHANGED dialog)
                   \/ (batches < MaxBatches /\ dialog' = [dialog EXCEPT ![p] = TRUE] /\ UNCHANGED lane)
                /\ UNCHANGED <<asks, batches>>
(* the session's work ends: whatever it kept is let go; it has no ask waiting *)
End(g) == /\ asks[g] = "none" /\ Keeps(g) # {}
          /\ lane' = [p \in Apps |-> IF p \in Keeps(g) THEN "none" ELSE lane[p]]
          /\ dialog' = [p \in Apps |-> IF p \in Keeps(g) THEN FALSE ELSE dialog[p]]
          /\ UNCHANGED <<asks, batches>>
Limit(p) == /\ ModalLimit /\ dialog[p]
            /\ lane' = [lane EXCEPT ![p] = "none"] /\ dialog' = [dialog EXCEPT ![p] = FALSE]
            /\ UNCHANGED <<asks, batches>>
Next == \/ \E g \in Agents : End(g)
        \/ \E g \in Agents, p \in Apps : Ask(g, p) \/ Grant(g, p) \/ Finish(g, p)
        \/ \E p \in Apps : Limit(p)
Spec == /\ Init /\ [][Next]_vars
        /\ \A p \in Apps : WF_vars(Limit(p))
        /\ \A g \in Agents : WF_vars(End(g))
        /\ \A g \in Agents, p \in Apps : SF_vars(Grant(g, p)) /\ WF_vars(Finish(g, p))
Waits(g, h) == g # h /\ asks[g] # "none" /\ lane[asks[g]] = h
NoCircle == ~(Waits("a", "b") /\ Waits("b", "a"))
OneInAnApp == \A p \in Apps : dialog[p] => lane[p] # "none"
EveryAskIsAnswered == \A g \in Agents : (asks[g] # "none") ~> (asks[g] = "none")
=============================================================================
