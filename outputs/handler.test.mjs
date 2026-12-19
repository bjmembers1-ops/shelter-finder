import test from 'node:test';
import assert from 'node:assert/strict';
import { submissionHandler } from './handler.ts';

const values = { SUPABASE_URL: 'https://database.example', SUPABASE_SERVICE_ROLE_KEY: 'test-only-key', ALLOWED_ORIGINS: 'https://frontend.example' };
globalThis.Deno = { env: { get: key => values[key] } };
const handler = submissionHandler('review');
const review = { shelterId: '01234567-89ab-cdef-0123-456789abcdef', name: 'Visitor', rating: 5, comment: 'Helpful directions.' };
function request(body = review, headers = {}) {
  return new Request('https://edge.example/submit-review', {
    method: 'POST', headers: { Origin: 'https://frontend.example', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
}
test('CORS accepts configured origins and rejects unrelated origins', async () => {
  const preflight = await handler(new Request('https://edge.example', { method: 'OPTIONS', headers: { Origin: 'https://frontend.example' } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://frontend.example');
  assert.equal((await handler(request(review, { Origin: 'https://unrelated.example' }))).status, 403);
});
test('rejects method, malformed JSON, oversized request, and invalid inputs before database', async () => {
  assert.equal((await handler(new Request('https://edge.example'))).status, 405);
  assert.equal((await handler(new Request('https://edge.example', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }))).status, 400);
  assert.equal((await handler(request(review, { 'Content-Length': '1100001' }))).status, 400);
  assert.equal((await handler(request({ ...review, rating: 8 }))).status, 400);
});
test('sends validated fields and HMAC IP to service-only RPC without exposing keys', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return Response.json({ review: { id: 'new-review', ...sent.body.p_review } });
  });
  const response = await handler(request(review, { 'X-Forwarded-For': '203.0.113.9' }));
  assert.equal(response.status, 201);
  assert.equal(sent.url, 'https://database.example/rest/v1/rpc/submit_review_with_limit');
  assert.match(sent.body.p_ip_hash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(sent.body).includes('203.0.113.9'), false);
  assert.equal(sent.body.p_review.reviewer_name, 'Visitor');
  assert.equal((await response.text()).includes(values.SUPABASE_SERVICE_ROLE_KEY), false);
});
test('maps rate-limit result to 429 and Retry-After', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Try later.', status: 429 }));
  const response = await handler(request());
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '3600');
});
test('ignores spoofed forwarding prefixes and untrusted alternate headers', async t => {
  const hashes = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    hashes.push(JSON.parse(init.body).p_ip_hash);
    return Response.json({ review: { id: 'test-review' } });
  });
  await handler(request(review, { 'X-Forwarded-For': 'fake-one, 203.0.113.9' }));
  await handler(request(review, { 'X-Forwarded-For': 'fake-two, 203.0.113.9' }));
  assert.equal(hashes[0], hashes[1]);
  await handler(request(review, { 'X-Real-IP': 'fake-one' }));
  await handler(request(review, { 'X-Real-IP': 'fake-two' }));
  assert.equal(hashes[2], hashes[3]);
});
