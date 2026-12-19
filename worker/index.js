// The server part of the site (wrangler.toml). Files in dist/ are served without it; it only sees other addresses:
//   POST /api/share      stores a packed journey (src/share.js) for a year, answers with its ID
//   GET  /api/share/<id> the packed journey back
//   GET  /api/fanart/<mbid>
//   /assets/<missing>    404, never cached
//   anything else        the app, which reads /s/<id> itself
import { unpackShare, SHARE } from '../src/share.js';
import { onRequestGet as fanart } from '../functions/api/fanart/[mbid].js';

const YEAR = 365 * 86400;
const text = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });

// the ID comes from the content, so sharing the same journey again gives the same link and restarts its year
async function idOf(packed) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(packed)));
  return btoa(String.fromCharCode(...hash)).replace(/[^A-Za-z0-9]/g, '').slice(0, 10);
}

async function save(request, env) {
  if (!(+request.headers.get('Content-Length') <= SHARE.MAX_CHARS)) return text('too big', 413);
  const { success } = await env.SHARE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? '' });
  if (!success) return text('too many links, try again in a minute', 429);
  const packed = await request.text();
  try { if (!await unpackShare(packed)) throw 0; } catch { return text('not a journey', 400); } // only real journeys are stored
  const id = await idOf(packed);
  try { await env.SHARES.put(id, packed, { expirationTtl: YEAR }); } catch { return text('could not save', 503); } // e.g. the day's free writes are used up
  return text(id);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url), [, api, what, id = ''] = pathname.split('/');
    if (api === 'api') {
      if (what === 'share' && request.method === 'POST' && !id) return save(request, env);
      if (request.method !== 'GET') return text('not allowed', 405);
      if (what === 'fanart') return fanart({ params: { mbid: id }, env });
      const packed = what === 'share' && SHARE.ID.test(id) ? await env.SHARES.get(id) : null;
      return packed ? text(packed) : text('not found', 404);
    }
    if (api === 'assets') return text('not found', 404); // mid-deploy a new file can be missing for a moment: the app's page in its place would get cached
    const page = await env.ASSETS.fetch(new Request(new URL('/', request.url), request));
    if (api !== 's') return page;
    const res = new Response(page.body, page);
    res.headers.set('X-Robots-Tag', 'noindex'); // people's journeys stay out of search engines
    return res;
  },
};
