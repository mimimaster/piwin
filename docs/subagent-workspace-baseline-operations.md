# Subagent workspace baseline rollout

This is a source-level rollout. Start a disposable Host with
`PIWIN_SUBAGENT_BASELINE=workspace` to opt new writer leases into the live
workspace snapshot and write-back path. Unset the variable to return new
writer leases to the legacy HEAD/index path. This is not a migration:
the persisted lease continues to determine how existing candidates apply
or resume. Retain its original base commit and frozen result ref.

In a separate checkout with synthetic data:

1. Stage one version of a file and leave a different version on disk. Add an
   untracked SDK module. A writer should see the disk version and SDK.
2. Change another part of the same file in the parent while the child runs.
   Applying the frozen result should retain that edit and touch only the
   child's output. Verify HEAD, the staging area, and the unrelated SDK.
3. Start a second writer without committing and verify it sees the previous
   apply. Create a conflicting edit and verify the candidate remains visible
   and parent files are unchanged. Replaying a settled apply must not write.
4. A reported summary isn't an apply receipt. Check task verdict, code
   integration, and verification separately after reconnecting or restarting.

Use an isolated Host, not an upgrade or a test against an active workspace.
Do not stage/stash to work around a refused capture. Sparse/unmerged indexes,
unsupported shapes or links, unsafe paths, and incompatible content
transformations can be refused. A failed or interrupted apply is not success;
inspect the retained result and current files before retrying.
