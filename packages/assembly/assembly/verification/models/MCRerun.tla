------------------------------- MODULE MCRerun ------------------------------
EXTENDS Rerun
\* a 的下游有 b、d（各自注入 a），b 的下游有 c；e 与它们无关。
R == {"a", "b", "c", "d", "e"}
Graph == [r \in R |-> CASE r = "b" -> {"a"} [] r = "d" -> {"a"} [] r = "c" -> {"b"} [] OTHER -> {}]
AllRerun == [r \in R |-> "rerun"]
DeepRestart == [r \in R |-> IF r = "c" THEN "restart" ELSE "rerun"]
=============================================================================
