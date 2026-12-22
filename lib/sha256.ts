// SHA-256 of a file read piece by piece. The browser's own crypto.subtle only hashes data that is
// in memory all at once, which a large upload never is. Tested against Node's crypto.
const K = new Uint32Array(64)
const START = new Uint32Array(8)
{
  // The constants are the fractional parts of cube and square roots of the first primes.
  const frac = (x: number) => ((x - Math.floor(x)) * 2 ** 32) >>> 0
  for (let n = 2, i = 0; i < 64; n++) {
    let prime = true
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false
    if (!prime) continue
    if (i < 8) START[i] = frac(Math.sqrt(n))
    K[i++] = frac(Math.cbrt(n))
  }
}

export function sha256Stream() {
  const h = START.slice()
  const w = new Uint32Array(64)
  const rest = new Uint8Array(64)
  let held = 0
  let total = 0

  function block(b: Uint8Array, at: number) {
    for (let i = 0; i < 16; i++, at += 4)
      w[i] = (b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!
      const y = w[i - 2]!
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0
    }
    let a = h[0]! | 0
    let b1 = h[1]! | 0
    let c = h[2]! | 0
    let d = h[3]! | 0
    let e = h[4]! | 0
    let f = h[5]! | 0
    let g = h[6]! | 0
    let h1 = h[7]! | 0
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (h1 + s1 + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (s0 + ((a & b1) ^ (a & c) ^ (b1 & c))) | 0
      h1 = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b1
      b1 = a
      a = (t1 + t2) | 0
    }
    h[0]! += a
    h[1]! += b1
    h[2]! += c
    h[3]! += d
    h[4]! += e
    h[5]! += f
    h[6]! += g
    h[7]! += h1
  }

  return {
    update(data: Uint8Array) {
      total += data.length
      let at = 0
      if (held) {
        at = Math.min(64 - held, data.length)
        rest.set(data.subarray(0, at), held)
        held += at
        if (held < 64) return
        block(rest, 0)
        held = 0
      }
      for (; at + 64 <= data.length; at += 64) block(data, at)
      rest.set(data.subarray(at))
      held = data.length - at
    },
    /** The digest as lowercase hex. Call once, at the end. */
    hex() {
      const end = new Uint8Array(held < 56 ? 64 : 128)
      end.set(rest.subarray(0, held))
      end[held] = 0x80
      const v = new DataView(end.buffer)
      v.setUint32(end.length - 8, Math.floor(total / 2 ** 29))
      v.setUint32(end.length - 4, (total * 8) >>> 0)
      for (let at = 0; at < end.length; at += 64) block(end, at)
      return [...h].map((x) => x.toString(16).padStart(8, '0')).join('')
    },
  }
}
