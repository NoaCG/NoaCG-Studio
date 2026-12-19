-- Restore the ordinary migration timeouts for the next local-stack seed, as in 0156.
set lock_timeout = '2s';
set statement_timeout = '1s';
