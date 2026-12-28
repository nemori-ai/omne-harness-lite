# To know how a code base or system works

The code decides. Documents, comments, and names say what someone meant.

1. Get the map first: what it is for, its entry points, its parts, where state lives, how it is built and run.
2. Follow one real case from the entry to its effect, and read each step in full. Then look at how the other cases differ from it.
3. For why it is so, read the history: the commit that brought the line in, its request and discussion, the test that guards it.
4. To say that something is never used, always holds, or happens in one place only, search all of it, also for the ways in which it is called by name, by configuration, or by generated code.
5. Run it where it is safe, when running settles a question faster than reading: a test, a small call, a log line in a copy. Leave the user's files as they were.
6. Cite the file and the line, and the version that you read. Explain the mechanism in the order in which it happens, with a drawing when more than a few parts take part. Say what you read, what you ran, and what you only infer.
