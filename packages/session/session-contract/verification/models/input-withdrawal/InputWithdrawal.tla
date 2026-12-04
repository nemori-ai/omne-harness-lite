----------------------------- MODULE InputWithdrawal -----------------------------
(* One original input X sent to one session through the durable request queue, and  *)
(* the withdrawal of X. The session's single writer decides every command in one     *)
(* commit, in this order: recall by operation, then the withdrawal gate, then the    *)
(* command's own rule (an archived session refuses an input). The parser reads X     *)
(* either as a message (operation O) or as a command (operation C); the reading is   *)
(* fixed for the run. W is the operation of the withdrawal, derived from X.          *)
(*                                                                                   *)
(* The writer's commit and the queue's "left" record are two steps: a restart        *)
(* between them loses the answer and keeps X queued, so X is delivered again. A      *)
(* client may send X again after its answer is lost and may withdraw more than once. *)
(* Archive and unarchive happen at any time. Each action is one commit; the order of *)
(* other inputs, Runs and the model view are not modelled. Safety only.             *)
(*                                                                                   *)
(* `Bug` drops one design rule; "none" is the design.                               *)
(*   "gate-before-recall":  the withdrawal gate runs before recall by operation.     *)
(*   "no-gate":             an input or a command never looks at W.                  *)
(*   "volatile-withdrawal": the withdrawal is kept outside the log; a restart loses it. *)
(*   "message-only":        the withdrawal looks only at O, not at C.                *)
EXTENDS Naturals, FiniteSets

CONSTANTS Bug, MaxSends, MaxWithdrawals, MaxRestarts

ASSUME Bug \in {"none", "gate-before-recall", "no-gate", "volatile-withdrawal", "message-only"}
ASSUME MaxSends \in Nat /\ MaxWithdrawals \in Nat /\ MaxRestarts \in Nat

VARIABLES
  reading,          \* how the parser reads X: "message" or "command"
  message,          \* O is committed: X was admitted as a message
  command,          \* C is committed: X was admitted as a command
  withdrawal,       \* the fact under W: "none", "withdrawn" or "confirmed"
  archived,         \* the session is archived
  queued,           \* X is in the request queue
  decided,          \* the writer's answer to the queued X before the queue records "left", or "no"
  sendAnswers,      \* answers handed to the sender of X
  withdrawAnswers,  \* answers handed to the withdrawing client
  sends, withdrawals, restarts

vars == <<reading, message, command, withdrawal, archived, queued, decided,
          sendAnswers, withdrawAnswers, sends, withdrawals, restarts>>

SendOutcomes == {"admitted", "recovered", "conflict", "archived"}

TypeOK ==
  /\ reading \in {"message", "command"}
  /\ message \in BOOLEAN /\ command \in BOOLEAN
  /\ withdrawal \in {"none", "withdrawn", "confirmed"}
  /\ archived \in BOOLEAN /\ queued \in BOOLEAN
  /\ decided \in SendOutcomes \cup {"no"}
  /\ sendAnswers \subseteq SendOutcomes
  /\ withdrawAnswers \subseteq {"withdrawn", "already-accepted"}
  /\ sends \in 0..MaxSends /\ withdrawals \in 0..MaxWithdrawals /\ restarts \in 0..MaxRestarts

Admitted == message \/ command

Init ==
  /\ reading \in {"message", "command"}
  /\ message = FALSE /\ command = FALSE /\ withdrawal = "none"
  /\ archived = FALSE /\ queued = FALSE /\ decided = "no"
  /\ sendAnswers = {} /\ withdrawAnswers = {}
  /\ sends = 0 /\ withdrawals = 0 /\ restarts = 0

(* Recall by operation: the operation X is delivered under is already committed.   *)
Recalled == IF reading = "message" THEN message ELSE command

Gate == Bug # "no-gate" /\ withdrawal # "none"

(* The writer's decision for one delivery of X.                                     *)
Decision ==
  IF Bug = "gate-before-recall"
    THEN CASE Gate -> "conflict" [] Recalled -> "recovered" [] archived -> "archived"
              [] OTHER -> "admitted"
    ELSE CASE Recalled -> "recovered" [] Gate -> "conflict" [] archived -> "archived"
              [] OTHER -> "admitted"

(* The client sends X; sending X again while it is queued is the same request.      *)
Send ==
  /\ sends < MaxSends /\ ~queued
  /\ queued' = TRUE /\ sends' = sends + 1
  /\ UNCHANGED <<reading, message, command, withdrawal, archived, decided,
                 sendAnswers, withdrawAnswers, withdrawals, restarts>>

(* The writer commits its decision for the queued X.                               *)
Deliver ==
  /\ queued /\ decided = "no"
  /\ decided' = Decision
  /\ message' = (message \/ (Decision = "admitted" /\ reading = "message"))
  /\ command' = (command \/ (Decision = "admitted" /\ reading = "command"))
  /\ UNCHANGED <<reading, withdrawal, archived, queued, sendAnswers, withdrawAnswers,
                 sends, withdrawals, restarts>>

(* Every decision is an outcome: the queue records "left" and hands the answer over. *)
Leave ==
  /\ decided # "no"
  /\ queued' = FALSE /\ decided' = "no" /\ sendAnswers' = sendAnswers \cup {decided}
  /\ UNCHANGED <<reading, message, command, withdrawal, archived, withdrawAnswers,
                 sends, withdrawals, restarts>>

(* The withdrawal: recall under W, else look at what X became.                     *)
WithdrawalDecision ==
  CASE withdrawal # "none" -> withdrawal
    [] message \/ (Bug # "message-only" /\ command) -> "confirmed"
    [] OTHER -> "withdrawn"

Withdraw ==
  /\ withdrawals < MaxWithdrawals
  /\ withdrawal' = WithdrawalDecision
  /\ withdrawAnswers' = withdrawAnswers \cup
       {IF WithdrawalDecision = "confirmed" THEN "already-accepted" ELSE "withdrawn"}
  /\ withdrawals' = withdrawals + 1
  /\ UNCHANGED <<reading, message, command, archived, queued, decided, sendAnswers,
                 sends, restarts>>

Archive ==
  /\ ~archived /\ archived' = TRUE
  /\ UNCHANGED <<reading, message, command, withdrawal, queued, decided, sendAnswers,
                 withdrawAnswers, sends, withdrawals, restarts>>

Unarchive ==
  /\ archived /\ archived' = FALSE
  /\ UNCHANGED <<reading, message, command, withdrawal, queued, decided, sendAnswers,
                 withdrawAnswers, sends, withdrawals, restarts>>

(* A restart loses the answer not yet handed over; the log and the queue stay.      *)
Restart ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1 /\ decided' = "no"
  /\ withdrawal' = IF Bug = "volatile-withdrawal" THEN "none" ELSE withdrawal
  /\ UNCHANGED <<reading, message, command, archived, queued, sendAnswers,
                 withdrawAnswers, sends, withdrawals>>

Next == Send \/ Deliver \/ Leave \/ Withdraw \/ Archive \/ Unarchive \/ Restart

Spec == Init /\ [][Next]_vars

(* I-1, I-2: once X is withdrawn it is never admitted, as a message or a command.   *)
WithdrawnNeverAdmitted == withdrawal = "withdrawn" => ~Admitted

(* I-3: each withdrawal answer stays true: "withdrawn" means never admitted;         *)
(* "already-accepted" means admitted.                                                *)
WithdrawAnswersTrue ==
  /\ "withdrawn" \in withdrawAnswers => ~Admitted
  /\ "already-accepted" \in withdrawAnswers => Admitted

(* I-4: every withdrawal of X gets the same answer.                                 *)
WithdrawAnswersAgree == Cardinality(withdrawAnswers) <= 1

(* The sender is told the truth: a conflict means X was not admitted; admitted and   *)
(* recovered mean it was; X is admitted at most once under its reading.              *)
SendAnswersTrue ==
  /\ "conflict" \in sendAnswers => ~Admitted
  /\ ({"admitted", "recovered"} \cap sendAnswers # {}) => Admitted
  /\ ~(message /\ command)
=====================================================================================
