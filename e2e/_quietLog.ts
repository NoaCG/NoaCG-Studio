// A stand-in backend's answer to an RPC it does not script: a quiet log for the two log reads, so
// the page reads "nothing after the head" rather than a failed read (#1698), and an empty list for
// anything else.
export function quietRpcBody(path: string): string {
  if (path.endsWith('/rpc/control_log_read')) return JSON.stringify({ head: 0, rows: [] });
  if (path.endsWith('/rpc/control_tail_seq')) return JSON.stringify({ epoch: null, rows: [] });
  return '[]';
}
