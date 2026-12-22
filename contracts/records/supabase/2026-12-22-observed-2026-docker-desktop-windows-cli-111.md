# Observation (supabase)

Recorded 2026-12-22 on `claude/fresh-local-stack` at ac2ef7859.

2026-12-22, Docker Desktop 29.10.2 for Windows, CLI 2.111.0: supabase start on an empty volume stopped at 0139 with SQLSTATE 57014, canceling the CLI's ledger insert, which carries the whole file and runs under its last statement_timeout of 30 ms. No network distance was involved. After 0139's own statements, on a new connection, the insert took about 1 ms at 8 and 13 KB and 42 to 46 ms at 16, 24 and 36 KB; with 60 KB already sent over the connection, 36 KB took about 2.5 ms. That fits TCP's first send window of about 14.5 KB followed by a wait of about 40 ms, which matches the delayed-ACK timer (inferred, not captured). The five large files that end short are 0075, 0139, 0140, 0142 and 0143. So npm run db:start and CI's configured stacks apply a copy with a last statement_timeout of 1000 ms added; three starts on an empty volume each applied all 162 migrations.
