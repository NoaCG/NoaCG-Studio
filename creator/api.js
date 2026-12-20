export async function api(route, input = {}, signal) {
  const response = await fetch('/' + route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Creator': document.querySelector('meta[name=creator-token]').content,
    },
    body: JSON.stringify(input),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Local Creator request failed.');
  return result;
}
