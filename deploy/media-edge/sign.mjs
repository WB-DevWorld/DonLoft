/* global TextEncoder, crypto, btoa */
// The media address signature (contract v1, docs/29-media.md). The API mints addresses with the
// same steps; apps with their own key can mint them too. Web Crypto only, so it runs in a Worker,
// in Node 24 and in a browser.
const enc = new TextEncoder()

const hmac = async (key, text) => {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)))
}

export const toBase64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** The key for one key ID: HMAC-SHA256(master, "donloft-media-key\n" + kid), 32 raw bytes. */
export const keyFor = (master, kid) => hmac(enc.encode(master), `donloft-media-key\n${kid}`)

/** The signature for `path` (for example /s/{scope}/{name}.webp) valid until `e` (unix seconds). */
export async function sign(master, kid, path, e) {
  return toBase64url(await hmac(await keyFor(master, kid), `${path}\n${e}`))
}
