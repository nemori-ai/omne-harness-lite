---------------------------- MODULE FormSecret ----------------------------
(* One form card with one encrypted field, the submissions people send for it, the secret custody that keeps the
   field's value, and the work the card belongs to: the Run that raised it, or the call when it outlives its Run.

   Two stores take part and there is no transaction across them. A submission first writes its value to the
   custody, then commits the card's decision, which carries a reference and never the value. A custody write can
   answer written, not written, or unknown. Two people may submit at once; one decision wins. The work consumes the
   decision and, while the work goes on, the consumer takes the value by the reference. A value that was not
   remembered is removed when the work ends.

   The rules under test:
     - KeyByOp: the custody key of a field carries the identity of the submission;
     - ConfirmUnknown: after an unknown write the submission looks the value up before it commits;
     - UseNeedsDecision: the custody gives a value only for the reference the decided card carries;
     - Sweep: a value that no pending card and no live work refers to is removed.

   Properties: a value handed to the consumer is the value of the winning submission (UsedIsChosen); while the
   work lives, the decided card's reference has that submission's value (DecidedHasValue); what is remembered is
   the winning value (RememberedIsChosen); after the work ends the custody keeps no one-time value (Cleaned).
   Every bad-*.cfg drops one rule and must end in a violation. *)
EXTENDS Naturals

CONSTANTS Ops, KeyByOp, ConfirmUnknown, UseNeedsDecision, Sweep, MaxCrashes

ASSUME /\ KeyByOp \in BOOLEAN /\ ConfirmUnknown \in BOOLEAN
       /\ UseNeedsDecision \in BOOLEAN /\ Sweep \in BOOLEAN

None == "none"
Keys == IF KeyByOp THEN Ops ELSE {"field"}
Key(o) == IF KeyByOp THEN o ELSE "field"

VARIABLES card,       \* pending, decided or void
          chosen,     \* the submission whose answer is the decision, or None
          phase,      \* per submission: idle, writing, written, unknown, failed or done
          vault,      \* per custody key: the submission whose value it holds, or None
          work,       \* waiting, consumed or ended
          remembered, \* the submission whose value the tenant keeps, or None
          used,       \* the values handed to the consumer
          crashes

vars == <<card, chosen, phase, vault, work, remembered, used, crashes>>

Init == /\ card = "pending" /\ chosen = None
        /\ phase = [o \in Ops |-> "idle"]
        /\ vault = [k \in Keys |-> None]
        /\ work = "waiting" /\ remembered = None /\ used = {} /\ crashes = 0

Submit(o) == /\ card = "pending" /\ work = "waiting" /\ phase[o] = "idle"
             /\ phase' = [phase EXCEPT ![o] = "writing"]
             /\ UNCHANGED <<card, chosen, vault, work, remembered, used, crashes>>

WriteOk(o) == /\ phase[o] = "writing"
              /\ vault' = [vault EXCEPT ![Key(o)] = o]
              /\ phase' = [phase EXCEPT ![o] = "written"]
              /\ UNCHANGED <<card, chosen, work, remembered, used, crashes>>

(* The custody does not say whether it wrote. *)
WriteLost(o) == /\ phase[o] = "writing"
                /\ \/ vault' = [vault EXCEPT ![Key(o)] = o]
                   \/ vault' = vault
                /\ phase' = [phase EXCEPT ![o] = "unknown"]
                /\ UNCHANGED <<card, chosen, work, remembered, used, crashes>>

WriteFail(o) == /\ phase[o] = "writing"
                /\ phase' = [phase EXCEPT ![o] = "failed"]
                /\ UNCHANGED <<card, chosen, vault, work, remembered, used, crashes>>

(* The same submission asks again: it sees its value, writes once more, or learns the card is no longer open. *)
Lookup(o) == /\ ConfirmUnknown /\ phase[o] = "unknown"
             /\ phase' = [phase EXCEPT ![o] = IF card # "pending" THEN "failed"
                                              ELSE IF vault[Key(o)] = o THEN "written" ELSE "writing"]
             /\ UNCHANGED <<card, chosen, vault, work, remembered, used, crashes>>

CanCommit(o) == phase[o] = "written" \/ (~ConfirmUnknown /\ phase[o] = "unknown")

(* One decision per card: the second submission is told the card is already decided. *)
Commit(o) == /\ CanCommit(o)
             /\ IF card = "pending" /\ work = "waiting"
                  THEN /\ card' = "decided" /\ chosen' = o
                       /\ phase' = [phase EXCEPT ![o] = "done"]
                  ELSE /\ phase' = [phase EXCEPT ![o] = "failed"]
                       /\ UNCHANGED <<card, chosen>>
             /\ UNCHANGED <<vault, work, remembered, used, crashes>>

Consume == /\ card = "decided" /\ work = "waiting"
           /\ work' = "consumed"
           /\ UNCHANGED <<card, chosen, phase, vault, remembered, used, crashes>>

(* The consumer takes a value by a reference while the work goes on. It learns the reference from the decision,
   so the custody does not ask whether the decision was consumed. *)
Use == /\ card = "decided" /\ work # "ended"
       /\ \E k \in Keys :
            /\ vault[k] # None
            /\ (UseNeedsDecision => k = Key(chosen))
            /\ used' = used \cup {vault[k]}
       /\ UNCHANGED <<card, chosen, phase, vault, work, remembered, crashes>>

(* The person asked to remember: the value is kept under the tenant, bound to where it may be used. *)
Remember == /\ work = "consumed" /\ remembered = None /\ vault[Key(chosen)] # None
            /\ remembered' = vault[Key(chosen)]
            /\ UNCHANGED <<card, chosen, phase, vault, work, used, crashes>>

(* The work ends: finished, cancelled or archived. A pending card is void. *)
End == /\ work \in {"waiting", "consumed"}
       /\ work' = "ended"
       /\ card' = IF card = "pending" THEN "void" ELSE card
       /\ UNCHANGED <<chosen, phase, vault, remembered, used, crashes>>

Live(k) == \/ card = "pending"
           \/ (chosen # None /\ k = Key(chosen) /\ work # "ended")

SweepOne(k) == /\ Sweep /\ vault[k] # None /\ ~Live(k)
               /\ vault' = [vault EXCEPT ![k] = None]
               /\ UNCHANGED <<card, chosen, phase, work, remembered, used, crashes>>

(* The server falls: a submission under way no longer knows what it did. Both stores keep what they had. *)
Crash == /\ crashes < MaxCrashes
         /\ crashes' = crashes + 1
         /\ phase' = [o \in Ops |-> IF phase[o] \in {"writing", "written"} THEN "unknown" ELSE phase[o]]
         /\ UNCHANGED <<card, chosen, vault, work, remembered, used>>

Next == \/ \E o \in Ops : Submit(o) \/ WriteOk(o) \/ WriteLost(o) \/ WriteFail(o) \/ Lookup(o) \/ Commit(o)
        \/ Consume \/ Use \/ Remember \/ End \/ Crash
        \/ \E k \in Keys : SweepOne(k)

Spec == Init /\ [][Next]_vars /\ \A k \in Keys : WF_vars(SweepOne(k))

UsedIsChosen == \A v \in used : v = chosen
DecidedHasValue == (card = "decided" /\ work # "ended") => vault[Key(chosen)] = chosen
RememberedIsChosen == remembered # None => remembered = chosen
Cleaned == (work = "ended") ~> (\A k \in Keys : vault[k] = None)
=============================================================================
