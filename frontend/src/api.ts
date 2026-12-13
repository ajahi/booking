export const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

// Users are mocked: one random id per browser.
export const userId = (() => {
  let id = localStorage.getItem('userId');
  if (!id) localStorage.setItem('userId', (id = `user-${crypto.randomUUID().slice(0, 8)}`));
  return id;
})();

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `request failed (${res.status})`);
  return data;
}
