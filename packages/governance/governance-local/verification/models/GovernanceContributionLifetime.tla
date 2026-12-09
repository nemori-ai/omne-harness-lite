-------------------- MODULE GovernanceContributionLifetime --------------------
EXTENDS Naturals, TLC
CONSTANTS Bad, Decls
VARIABLE x
vars == <<x>>
Init == x = [state |-> "absent", sent |-> FALSE, inFlight |-> FALSE,
             callActive |-> TRUE, active |-> {}, sibling |-> TRUE,
             closing |-> FALSE, retired |-> FALSE, closed |-> FALSE,
             committedEver |-> FALSE]
Send == /\ ~x.sent /\ (x.callActive \/ Bad = "late-send")
        /\ (~x.closing \/ Bad = "late-send")
        /\ x' = [x EXCEPT !.sent = TRUE, !.inFlight = TRUE]
Arrival == /\ x.inFlight /\ x.state = "absent"
           /\ x' = [x EXCEPT !.state = "accepted", !.inFlight = FALSE]
FinishCall == /\ x.callActive /\ (x.sent \/ x.closing)
              /\ x' = [x EXCEPT !.callActive = FALSE]
Commit == /\ x.state = "accepted"
          /\ x' = [x EXCEPT !.state = "committed", !.active = Decls, !.committedEver = TRUE]
Withdraw(d) == /\ x.state = "committed" /\ d \in x.active
               /\ x' = [x EXCEPT !.active = @ \ {d}]
Left == IF Bad = "partial-retire" /\ x.active # {}
        THEN {x.active \ {d} : d \in x.active} ELSE {{}}
BeginClose == /\ ~x.closing /\ x' = [x EXCEPT !.closing = TRUE]
Retire == /\ x.closing /\ x.state \in {"accepted", "committed", "aborted"}
          /\ \E rest \in Left :
               x' = [x EXCEPT !.state = IF x.state = "accepted" \/ Bad = "rewrite-receipt" THEN "aborted" ELSE @,
                         !.active = rest, !.retired = TRUE,
                         !.sibling = IF Bad = "sibling" THEN FALSE ELSE @]
DeclareClosed == /\ x.closing
                 /\ ((~x.callActive /\ ~x.inFlight) \/ Bad = "early-close")
                 /\ (x.state = "absent" \/ (x.state \in {"committed", "aborted"} /\ x.retired))
                 /\ x' = [x EXCEPT !.closed = TRUE]
Observe == UNCHANGED x
Next == Send \/ Arrival \/ FinishCall \/ Commit \/ (\E d \in Decls : Withdraw(d))
        \/ BeginClose \/ Retire \/ DeclareClosed \/ Observe
ClosedIsQuiescent == x.closed => ~x.callActive /\ ~x.inFlight /\ x.active = {}
PreservedReceipt == x.committedEver => x.state = "committed"
SiblingPreserved == x.sibling
Spec == Init /\ [][Next]_vars
=============================================================================
