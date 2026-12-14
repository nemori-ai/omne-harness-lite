---------------------------- MODULE MemberViews ----------------------------
(* Whether an account is a member of a tenant, as several worker processes answer it. The fact is in the identity
   domain, which the storage service keeps for all of them and numbers by commit. Every process may commit to it, and
   every process keeps a view of what it last read, so that a request does not read storage each time.

   A request passes the unit gate of its process, which asks the storage service; then its handler asks whether the
   caller is a member. How a view learns of another process's commit is the rule under test:
     - Fresh = "own": a process clears its view after its own commit only;
     - Fresh = "notice": the storage service also tells every process of each commit, some time after it;
     - Fresh = "index": the gate brings back the position the identity domain has committed to, and a view read
       before that position is read again before it answers.

   Property: the answer was the fact at some moment between the request's arrival and its answer (ViewCurrent). A
   member removed before the request arrived is therefore never answered a member. *)
EXTENDS Naturals

CONSTANTS Procs, Fresh, MaxCommits

ASSUME Fresh \in {"own", "notice", "index"}

VARIABLES member,   \* the fact
          pos,      \* commits of the identity domain so far
          view,     \* what the process last read: none, yes or no
          readAt,   \* the position the view was read at
          told,     \* the position the process was told of
          req,      \* the one request: its phase, its process, the position its gate read, its answer
          sawYes, sawNo

vars == <<member, pos, view, readAt, told, req, sawYes, sawNo>>

Idle == [phase |-> "idle", at |-> 0, idx |-> 0, answer |-> "none"]
Said(fact) == IF fact THEN "yes" ELSE "no"

Init == /\ member = TRUE /\ pos = 0 /\ view = [p \in Procs |-> "none"] /\ readAt = [p \in Procs |-> 0]
        /\ told = [p \in Procs |-> 0] /\ req = Idle /\ sawYes = FALSE /\ sawNo = FALSE

Commit(p) == /\ pos < MaxCommits /\ member' = ~member /\ pos' = pos + 1
             /\ view' = [view EXCEPT ![p] = "none"]
             /\ UNCHANGED <<readAt, told, req>>

Notice(p) == /\ Fresh # "own" /\ told[p] < pos /\ told' = [told EXCEPT ![p] = pos]
             /\ view' = [view EXCEPT ![p] = "none"]
             /\ UNCHANGED <<member, pos, readAt, req>>

Arrive(q) == /\ req.phase = "idle" /\ req' = [phase |-> "gate", at |-> q, idx |-> 0, answer |-> "none"]
             /\ UNCHANGED <<member, pos, view, readAt, told>>

Gate == /\ req.phase = "gate" /\ req' = [req EXCEPT !.phase = "judge", !.idx = pos]
        /\ UNCHANGED <<member, pos, view, readAt, told>>

Judge == /\ req.phase = "judge"
         /\ LET q == req.at
                stale == Fresh = "index" /\ readAt[q] < req.idx
            IN IF view[q] = "none" \/ stale
               THEN /\ view' = [view EXCEPT ![q] = Said(member)] /\ readAt' = [readAt EXCEPT ![q] = pos]
                    /\ req' = [req EXCEPT !.phase = "answered", !.answer = Said(member)]
               ELSE /\ req' = [req EXCEPT !.phase = "answered", !.answer = view[q]]
                    /\ UNCHANGED <<view, readAt>>
         /\ UNCHANGED <<member, pos, told>>

Forget == /\ req.phase = "answered" /\ req' = Idle /\ UNCHANGED <<member, pos, view, readAt, told>>

Step == \/ \E p \in Procs : Commit(p) \/ Notice(p) \/ Arrive(p)
        \/ Gate \/ Judge \/ Forget

Watch == LET open == req.phase \in {"gate", "judge"} \/ req'.phase \in {"gate", "judge"}
         IN /\ sawYes' = IF req'.phase = "idle" THEN FALSE
                         ELSE IF req.phase = "idle" THEN member \/ member'
                         ELSE IF open THEN sawYes \/ member' ELSE sawYes
            /\ sawNo' = IF req'.phase = "idle" THEN FALSE
                        ELSE IF req.phase = "idle" THEN ~member \/ ~member'
                        ELSE IF open THEN sawNo \/ ~member' ELSE sawNo

Next == Step /\ Watch
Spec == Init /\ [][Next]_vars

ViewCurrent == req.phase = "answered" =>
                 /\ req.answer = "yes" => sawYes
                 /\ req.answer = "no" => sawNo
=============================================================================
