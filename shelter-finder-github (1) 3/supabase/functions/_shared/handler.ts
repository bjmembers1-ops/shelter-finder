import { ValidationError, validateReview, validateShelter } from './validation.mjs';

const maxBodyBytes = 1100000;
const defaultOrigins = ['https://bjmembers1-ops.github.io', 'http://localhost:3000', 'http://127.0.0.1:3000'];

function cors(request: Request): Record<string, string> | null {
  const origin = request.headers.get('origin');
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') || defaultOrigins.join(','))
    .split(',').map(value => value.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) return null;
  return {
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

async function readJson(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new ValidationError('Content-Type must be application/json.');
  }
  const declared = request.headers.get('content-length');
  if (declared && Number(declared) > maxBodyBytes) throw new ValidationError('Request is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new ValidationError('A JSON request body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) { await reader.cancel(); throw new ValidationError('Request is too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ValidationError('Request body must contain valid JSON.'); }
}

async function hashIp(request: Request, secret: string): Promise<string> {
  // The deployment gateway must append/overwrite the connecting peer address.
  // Ignore caller-controlled prefixes in a forwarded chain. If the gateway
  // supplies no address, use one shared bucket rather than trusting arbitrary
  // client-supplied CF-Connecting-IP/X-Real-IP values.
  const ip = request.headers.get('x-forwarded-for')?.split(',').map(value => value.trim()).filter(Boolean).at(-1) || 'unknown';
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(ip)));
  return [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function submissionHandler(kind: 'shelter' | 'review') {
  return async (request: Request): Promise<Response> => {
    const corsHeaders = cors(request);
    const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), {
      status, headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
    });
    if (!corsHeaders) return json({ error: 'This origin is not allowed.' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== 'POST') return json({ error: 'Use POST for submissions.' }, 405, { Allow: 'POST, OPTIONS' });
    try {
      const input = await readJson(request);
      const payload = kind === 'shelter' ? validateShelter(input) : validateReview(input);
      const supabaseUrl = Deno.env.get('SUPABASE_URL');
      const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !serviceKey) return json({ error: 'Submission service is not configured.' }, 503);
      const ipHash = await hashIp(request, Deno.env.get('IP_HASH_SALT') || serviceKey);
      const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/submit_${kind}_with_limit`, {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ [`p_${kind}`]: payload, p_ip_hash: ipHash }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || typeof result !== 'object') {
        console.error(`submit-${kind}: database request failed with HTTP ${response.status}`);
        return json({ error: 'Submission could not be saved. Please try again later.' }, 503);
      }
      if (result.error) {
        const status = [400, 404, 409, 429].includes(result.status) ? result.status : 400;
        return json({ error: result.error }, status, status === 429 ? { 'Retry-After': '3600' } : {});
      }
      return json(result, 201);
    } catch (error) {
      if (error instanceof ValidationError) return json({ error: error.message }, 400);
      console.error(`submit-${kind}: request could not be completed`);
      return json({ error: 'Submission service is temporarily unavailable.' }, 503);
    }
  };
}
