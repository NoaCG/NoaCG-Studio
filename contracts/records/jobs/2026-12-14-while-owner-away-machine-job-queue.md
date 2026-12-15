# jobs/while-owner-away-machine-job-queue

Rule: `jobs/while-owner-away-machine-job-queue`. Recorded 2026-12-14 on `claude/ap-jobs-floor-window` at ec0ccdb.

Issue #3403: the only way to lower the away floor was NOACG_JOBS_FREE_MB at runner start, and stopping the shared runner was refused twice on one night wave, so browser jobs waited about an hour at 2.4 to 3.3 GB free. The floor command writes floor.json, which the running runner re-reads each pass; it expires within 12 hours and cannot go below 2.8 GB (one worker at its worst measured take plus the #855 gigabyte).

Why a rule rather than a fix, a mechanism or a check: It replaces the existing rule only to name the command that now carries it out; the judgement of when the owner is away and whether to ask stays with the session, which no check can make.
