// A mock cloud's answer to a sync push that names the version it read (src/backend/supabaseProvider.ts,
// #2925): `PATCH /rest/v1/documents?id=eq.<id>&body->>updatedAt=in.(<versions>)` updates the row only
// while it holds one of those versions, and answers the rows it updated, as PostgREST does.

type Row = { id: string; body: { updatedAt?: unknown } };

export function conditionalUpdate<R extends Row>(url: URL, rows: Map<string, R>, changes: Partial<R>): { body: R['body'] }[] {
  const id = url.searchParams.get('id')?.replace(/^eq\./, '');
  const held = id === undefined ? undefined : rows.get(id);
  const versions = url.searchParams.get('body->>updatedAt')?.replace(/^in\.\(|\)$/g, '').replace(/"/g, '').split(',');
  if (!held || (versions && !versions.includes(String(held.body.updatedAt)))) return [];
  const row = { ...held, ...changes };
  rows.set(held.id, row);
  return [{ body: row.body }];
}
