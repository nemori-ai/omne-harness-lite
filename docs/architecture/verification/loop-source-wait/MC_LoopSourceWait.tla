---------------------------- MODULE MC_LoopSourceWait ----------------------------
EXTENDS LoopSourceWait
MCCalls == {"c1", "c2", "c3"}
MCSources == {"s1", "s2"}
MCSourceOf == [c \in MCCalls |-> IF c = "c3" THEN "s2" ELSE "s1"]
=============================================================================
