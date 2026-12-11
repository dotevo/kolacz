// Sharing a song as a link: the code is compressed (deflate) and stored base64url in the URL hash.
// Too long for a link -> comments are dropped; still too long -> the song cannot be shared this way.

/** Longest link we hand out. Browsers accept far more, but chats and mail clients often cut long URLs. */
export const SHARE_MAX_URL = 8000;
const PREFIX = 'song=';

export type ShareStatus = 'full' | 'noComments' | 'tooLong';

export interface ShareResult {
  status: ShareStatus;
  /** null when tooLong */
  url: string | null;
  /** Length of the link (of the best attempt when tooLong). */
  length: number;
}

/**
 * Removes `// line` and `/* block *\/` comments, trailing spaces and runs of blank lines.
 * Comment markers inside "double", 'single' and `template` strings are left alone.
 */
export function stripComments(code: string): string {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n && code[j] !== ch) {
        if (code[j] === '\\') j++;
        if (ch !== '`' && code[j] === '\n') break; // unterminated: stop at line end
        j++;
      }
      out += code.slice(i, Math.min(n, j + 1));
      i = j + 1;
    } else if (ch === '/' && code[i + 1] === '/') {
      while (i < n && code[i] !== '\n') i++;
    } else if (ch === '/' && code[i + 1] === '*') {
      const e = code.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- base64url ----------

export function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64UrlToBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipeThrough(data: Uint8Array, stream: { readable: ReadableStream; writable: WritableStream }): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  void w.write(data as unknown as BufferSource).catch(() => undefined);
  void w.close().catch(() => undefined);
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

const hasCompression = (): boolean => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** `z.<deflate-raw, base64url>` where available, otherwise `r.<utf-8, base64url>` (longer, but works everywhere). */
export async function encodePayload(code: string): Promise<string> {
  const raw = new TextEncoder().encode(code);
  if (hasCompression()) {
    try {
      return 'z.' + bytesToB64Url(await pipeThrough(raw, new CompressionStream('deflate-raw')));
    } catch {
      /* fall through */
    }
  }
  return 'r.' + bytesToB64Url(raw);
}

/** Returns null when the payload is damaged or unsupported. */
export async function decodePayload(payload: string): Promise<string | null> {
  try {
    const kind = payload.slice(0, 2);
    const bytes = b64UrlToBytes(payload.slice(2));
    if (kind === 'r.') return new TextDecoder().decode(bytes);
    if (kind === 'z.' && hasCompression()) {
      return new TextDecoder().decode(await pipeThrough(bytes, new DecompressionStream('deflate-raw')));
    }
  } catch {
    /* damaged link */
  }
  return null;
}

/** Link for a song: full text if it fits, otherwise without comments, otherwise none. */
export async function buildShare(code: string, base: string, maxUrl = SHARE_MAX_URL): Promise<ShareResult> {
  const mk = async (c: string) => `${base}#${PREFIX}${await encodePayload(c)}`;
  const full = await mk(code);
  if (full.length <= maxUrl) return { status: 'full', url: full, length: full.length };
  const bare = await mk(stripComments(code));
  if (bare.length <= maxUrl) return { status: 'noComments', url: bare, length: bare.length };
  return { status: 'tooLong', url: null, length: bare.length };
}

/** Song carried by a location hash (`#song=…`), or null. */
export async function readShareHash(hash: string): Promise<string | null> {
  const h = hash.replace(/^#/, '');
  if (!h.startsWith(PREFIX)) return null;
  return decodePayload(h.slice(PREFIX.length));
}
