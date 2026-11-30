---- MODULE MCAttentionHost ----
EXTENDS AttentionHost
\* two batches: x is urgent-ish, y is a slower digest; the switch makes y faster and x slower
mcBatchOf == [i \in Items |-> IF i = "c" THEN "y" ELSE "x"]
mcBound == [b \in Batches |-> IF b = "x" THEN 2 ELSE 4]
mcBound2 == [b \in Batches |-> IF b = "x" THEN 3 ELSE 2]
mcShort == [b \in Batches |-> IF b = "x" THEN 1 ELSE 4]
mcWide == [b \in Batches |-> IF b = "x" THEN 3 ELSE 5]
mcWide2 == [b \in Batches |-> IF b = "x" THEN 4 ELSE 3]
====
