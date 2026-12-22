------------------------------ MODULE Stop ------------------------------
(* The person stops the desktop work while the turn of the agent is still alive and goes on calling. *)
EXTENDS Naturals
CONSTANTS Remember, (* the stop is a state every later call meets, not only the end of the batch under way *)
          MaxCalls
VARIABLES batch, stopped, wanted, calls, after
vars == <<batch, stopped, wanted, calls, after>>
(* wanted: the person's own view, true from the stop until the person says go on *)
Init == batch = "none" /\ stopped = FALSE /\ wanted = FALSE /\ calls = 0 /\ after = FALSE
Call == /\ batch = "none" /\ calls < MaxCalls /\ calls' = calls + 1
        /\ batch' = IF Remember /\ stopped THEN "none" ELSE "runs"
        /\ UNCHANGED <<stopped, wanted, after>>
Key == /\ batch = "runs" /\ after' = (after \/ wanted) /\ UNCHANGED <<batch, stopped, wanted, calls>>
End == batch = "runs" /\ batch' = "none" /\ UNCHANGED <<stopped, wanted, calls, after>>
PersonStops == /\ ~wanted /\ wanted' = TRUE /\ stopped' = TRUE /\ batch' = "none" /\ UNCHANGED <<calls, after>>
PersonGoesOn == wanted /\ wanted' = FALSE /\ stopped' = FALSE /\ UNCHANGED <<batch, calls, after>>
Next == Call \/ Key \/ End \/ PersonStops \/ PersonGoesOn
Spec == Init /\ [][Next]_vars
NothingAfterAStop == ~after
=============================================================================
