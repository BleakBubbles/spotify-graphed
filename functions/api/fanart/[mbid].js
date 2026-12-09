// Cloudflare Pages Function: GET /api/fanart/<mbid>
// Calls fanart.tv with the key held as a Cloudflare secret (FANART_KEY), so the key never reaches
// the browser. Returns only { artistthumb: [...] }; an artist fanart.tv doesn't know gets an empty list.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const json = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
});

export async function onRequestGet({ params, env }) {
  const mbid = String(params.mbid ?? '');
  if (!UUID.test(mbid)) return json({ error: 'not a MusicBrainz ID' }, 400);
  if (!env.FANART_KEY) return json({ error: 'FANART_KEY secret not set' }, 401); // the app stops asking on 401

  let res;
  try {
    // cf.cacheTtl: Cloudflare caches fanart.tv's answer at the edge for a day, which saves quota
    res = await fetch(`https://webservice.fanart.tv/v3/music/${mbid}?api_key=${encodeURIComponent(env.FANART_KEY)}`,
      { cf: { cacheTtl: 86400, cacheEverything: true } });
  } catch {
    return json({ error: 'fanart.tv unreachable' }, 502);
  }
  if (res.status === 404) return json({ artistthumb: [] }, 200, 86400);
  if (res.status === 401 || res.status === 403) return json({ error: 'fanart.tv rejected the key' }, 401);
  if (!res.ok) return json({ error: `fanart.tv answered ${res.status}` }, 502);
  const body = await res.json().catch(() => null);
  const thumbs = Array.isArray(body?.artistthumb) ? body.artistthumb.map(({ url, likes }) => ({ url, likes })) : [];
  return json({ artistthumb: thumbs }, 200, 86400);
}
