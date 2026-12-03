---------------------------- MODULE WebSearch ----------------------------
EXTENDS Naturals, Sequences
CONSTANT Fault

VARIABLES tenant, route, revision, generation, mounted, budget,
          phase, accepted, step, receipt, sent, lostAt
vars == <<tenant, route, revision, generation, mounted, budget,
          phase, accepted, step, receipt, sent, lostAt>>

Tenants == {"alice", "bob"}
Targets == {"A", "B"}
Stamp == [owner |-> tenant, dest |-> route[tenant], rev |-> revision[tenant],
          gen |-> generation[tenant]]
SameEngine == mounted[tenant] /\ generation[tenant] = accepted.gen

Init ==
    /\ tenant \in Tenants /\ budget \in 1..2
    /\ route = [t \in Tenants |-> "A"]
    /\ revision = [t \in Tenants |-> 1]
    /\ generation = [t \in Tenants |-> 1]
    /\ mounted = [t \in Tenants |-> TRUE]
    /\ phase = "new" /\ accepted = "none" /\ step = 1
    /\ receipt = {} /\ sent = <<>> /\ lostAt = 0

Edit ==
    \E t \in Tenants, d \in Targets:
        /\ revision[t] < 3
        /\ route' = [route EXCEPT ![t] = d]
        /\ revision' = [revision EXCEPT ![t] = @ + 1]
        /\ UNCHANGED <<tenant, generation, mounted, budget, phase, accepted,
                       step, receipt, sent, lostAt>>

Unload ==
    \E t \in Tenants:
        /\ mounted[t] /\ mounted' = [mounted EXCEPT ![t] = FALSE]
        /\ UNCHANGED <<tenant, route, revision, generation, budget, phase,
                       accepted, step, receipt, sent, lostAt>>

Reload ==
    \E t \in Tenants:
        /\ ~mounted[t] /\ generation[t] < 2
        /\ generation' = [generation EXCEPT ![t] = @ + 1]
        /\ mounted' = [mounted EXCEPT ![t] = TRUE]
        /\ UNCHANGED <<tenant, route, revision, budget, phase, accepted,
                       step, receipt, sent, lostAt>>

Admit ==
    /\ phase = "new" /\ mounted[tenant]
    /\ accepted' = Stamp /\ phase' = "approved"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   step, receipt, sent, lostAt>>

Claim ==
    /\ phase = "approved" /\ SameEngine /\ Stamp = accepted
    /\ phase' = "claimed"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, receipt, sent, lostAt>>

Send ==
    /\ phase = "claimed" /\ SameEngine
    /\ sent' = Append(sent, [target |-> IF Fault = "rebind" THEN Stamp ELSE accepted,
                             position |-> step, predecessor |-> receipt])
    /\ phase' = "sent"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, receipt, lostAt>>

PauseReceipt ==
    /\ phase = "sent" /\ step = 1
    /\ receipt' = {[target |-> sent[1].target, position |-> sent[1].position]}
    /\ phase' = "paused"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, sent, lostAt>>

Continue ==
    /\ (phase = "paused" \/ (Fault = "no-receipt" /\ phase = "sent"))
    /\ (step < budget \/ Fault = "over-budget") /\ step = 1 /\ SameEngine
    /\ phase' = "claimed" /\ step' = 2
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, receipt, sent, lostAt>>

Stop ==
    /\ phase \in {"approved", "claimed", "sent", "paused"}
    /\ phase' = "closed"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, receipt, sent, lostAt>>

Lose ==
    /\ phase \in {"claimed", "sent"}
    /\ phase' = "unknown" /\ lostAt' = Len(sent) + 1
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, receipt, sent>>

Recover ==
    /\ phase = "unknown"
    /\ phase' = IF Fault = "replay" THEN "claimed" ELSE "closed"
    /\ UNCHANGED <<tenant, route, revision, generation, mounted, budget,
                   accepted, step, receipt, sent, lostAt>>

Next == Edit \/ Unload \/ Reload \/ Admit \/ Claim \/ Send \/ PauseReceipt
        \/ Continue \/ Stop \/ Lose \/ Recover
Spec == Init /\ [][Next]_vars

ExactTarget == \A i \in 1..Len(sent): sent[i].target = accepted
Once == \A i,j \in 1..Len(sent): sent[i].position = sent[j].position => i = j
WithinBudget == Len(sent) <= budget
UnknownNeverResends == lostAt > 0 => Len(sent) + 1 = lostAt
ReceiptBeforeContinuation ==
    \A i \in 1..Len(sent):
        sent[i].position > 1 =>
            /\ i > 1
            /\ sent[i].predecessor = {[target |-> sent[i-1].target,
                                       position |-> sent[i-1].position]}
SameDestination == \A i \in 1..Len(sent): sent[i].target.dest = accepted.dest
NoContinuation == Len(sent) < 2
=============================================================================
