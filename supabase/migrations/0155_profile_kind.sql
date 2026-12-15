-- live-path change: documents_kind_check on documents re-added with 'profile', not valid
--
-- ACCOUNT STYLE PROFILE (docs/work-specs/account-style-profile/spec.md, AC-1; #3435).
--
-- documents.kind grows 'profile': one small record per account holding the working mode the agent
-- uses, the default brand for new graphics (until now a pointer in one browser's storage), and the
-- graphics starred as favourites with a note. It syncs like the other per-account singletons
-- (brand, project): the client writes it under a per-user deterministic id, so the primary key
-- alone keeps it to one row per account, and the existing owner-only policies cover it.
--
-- Only the kind check changes, so nothing else about the table, its policies or grants moves.
-- The check is re-added NOT VALID: every existing row already satisfies the wider list, and a
-- validating scan of the library table would hold a client's write for as long as it takes. New
-- and updated rows are checked from this file on, exactly as before.
-- Revert: re-add 0009's list (drop then add, not valid), after deleting any 'profile' rows.

set lock_timeout = '50ms';
set statement_timeout = '80ms';

alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check
  check (kind in ('packet', 'look', 'project', 'brand', 'show', 'video', 'graphic', 'profile')) not valid;

set statement_timeout = '30ms';
