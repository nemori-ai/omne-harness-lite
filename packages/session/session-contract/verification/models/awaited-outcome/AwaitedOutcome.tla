---------------------------- MODULE AwaitedOutcome ----------------------------
(* One Run and one tool call a node of its loop waits for. Tool moves the call to the
   background and delivers its result later. Each action is one commit of its owner. The model
   checks who consumes the result: the node, or the conversation as an input, never both.
   Names follow background-outcome.ts (Session) and engine/drive.ts (Agent). *)

VARIABLES tool, run, node, seen, letGoEarly

vars == <<tool, run, node, seen, letGoEarly>>

(* The rules of the design. Each mutation of models.json changes exactly one of them. *)
Processed == node = "fed"
StillAwaited == run = "active"
MayAdvance == run = "active"
Disposition == IF Processed \/ StillAwaited THEN "kept" ELSE "input"

Init ==
  /\ tool = "front"
  /\ run = "active"
  /\ node = "waiting"
  /\ seen = "none"
  /\ letGoEarly = FALSE

(* Tool pushes the placeholder, then the result, to the place the call was made from. *)
Placeholder ==
  /\ tool = "front"
  /\ tool' = "background"
  /\ UNCHANGED <<run, node, seen, letGoEarly>>

Result ==
  /\ tool = "background"
  /\ tool' = "done"
  /\ UNCHANGED <<run, node, seen, letGoEarly>>

(* The drive feeds the real result to the node; a placeholder alone feeds nothing. *)
Feed ==
  /\ MayAdvance
  /\ tool = "done"
  /\ node = "waiting"
  /\ node' = "fed"
  /\ UNCHANGED <<tool, run, seen, letGoEarly>>

(* Session accepts a cancel of the Run: the right to advance is revoked in that commit. *)
Cancel ==
  /\ run = "active"
  /\ run' = "cancelling"
  /\ UNCHANGED <<tool, node, seen, letGoEarly>>

(* Closing hands a call still owed to the custodian; it stops nothing and feeds nothing. *)
HandOver ==
  /\ run = "cancelling"
  /\ node = "waiting"
  /\ node' = "handed"
  /\ letGoEarly' = (tool # "done")
  /\ UNCHANGED <<tool, run, seen>>

(* A Run ends when nothing of it is owed: completed after the node was fed, or cancelled. *)
End ==
  /\ \/ run = "active" /\ node = "fed"
     \/ run = "cancelling" /\ node # "waiting"
  /\ run' = "ended"
  /\ UNCHANGED <<tool, node, seen, letGoEarly>>

(* Session interprets the kept result once: it settles the background call, and decides. *)
Interpret ==
  /\ tool = "done"
  /\ seen = "none"
  /\ seen' = Disposition
  /\ UNCHANGED <<tool, run, node, letGoEarly>>

Next == Placeholder \/ Result \/ Feed \/ Cancel \/ HandOver \/ End \/ Interpret

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ tool \in {"front", "background", "done"}
  /\ run \in {"active", "cancelling", "ended"}
  /\ node \in {"waiting", "fed", "handed"}
  /\ seen \in {"none", "kept", "input"}
  /\ letGoEarly \in BOOLEAN

(* One result, one consumer: the node and the conversation never both take it. *)
OneConsumer == ~(node = "fed" /\ seen = "input")

(* A Run does not end while a call of it is neither fed nor handed over. *)
NothingOwedAtEnd == run = "ended" => node # "waiting"

(* A Run that let the call go before its result existed gets the result back as an input. *)
LetGoComesBack == (letGoEarly /\ seen # "none") => seen = "input"

(* A result Session keeps has, or had, a reader in its Run: the node was fed, will be fed, or
   the result was there before the Run let go, as for a call that ends just before a cancel. *)
KeptHadReader == seen = "kept" => (node = "fed" \/ run = "active" \/ ~letGoEarly)
=============================================================================
