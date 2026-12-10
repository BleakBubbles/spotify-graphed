// Reads files out of a .zip with the platform's own DecompressionStream (browsers and Node 18+), so the Spotify
// export can be dropped in as downloaded. Uses the central directory, so entries written with data descriptors
// (sizes not in the local header) work too.
// shortcut: no ZIP64 (entries or archives over 4 GB) and no encryption; Spotify's exports are far smaller.

/** The entries of a zip (an ArrayBuffer) whose path passes `want`, as [{ name, text }] in archive order. */
export async function unzip(buf, want = () => true) {
  const v = new DataView(buf), dec = new TextDecoder(), out = [];
  let e = buf.byteLength - 22; // the end-of-central-directory record, after any archive comment
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), local = v.getUint32(p + 42, true);
    const nameLen = v.getUint16(p + 28, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (name.endsWith('/') || !want(name)) continue;
    if (size === 0xffffffff || local === 0xffffffff) throw new Error(`${name} is too large (ZIP64)`);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = new Uint8Array(buf, start, size);
    if (method !== 0 && method !== 8) throw new Error(`${name} uses an unsupported compression`);
    const bytes = method === 0 ? data
      : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    out.push({ name, text: dec.decode(bytes) });
  }
  return out;
}
