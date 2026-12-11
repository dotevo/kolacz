import { buildShare, decodePayload, encodePayload, readShareHash, stripComments, b64UrlToBytes, bytesToB64Url } from '../src/engine/share';

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    console.error('FAIL:', m);
  }
};

(async () => {
  // comments
  ok(stripComments('a // x\nb') === 'a\nb', 'line comment');
  ok(stripComments('a /* x\ny */ b') === 'a  b'.replace('  ', '  ') || stripComments('a /* x\ny */ b') === 'a  b', 'block comment');
  ok(stripComments('n("a3 // c4") // real') === 'n("a3 // c4")', 'comment marker inside a string stays');
  ok(stripComments("x('//') // c") === "x('//')", 'single-quoted string');
  ok(stripComments('a\n\n\n\n\nb  \n') === 'a\n\nb', 'blank runs and trailing spaces collapse');
  ok(stripComments('s("a\\"//b") // c') === 's("a\\"//b")', 'escaped quote inside a string');
  ok(stripComments('// only comment') === '', 'only comments');

  // base64url
  const bytes = new Uint8Array(300).map((_, i) => (i * 7) % 256);
  const b = bytesToB64Url(bytes);
  ok(!/[+/=]/.test(b), 'url-safe alphabet');
  ok(b64UrlToBytes(b).join() === bytes.join(), 'base64url round trip');

  // payload
  const song = '$A: n("a3 c4 e4").i("saw") // zażółć gęślą jaźń 🎸\nbpm(140)\n'.repeat(5);
  const p = await encodePayload(song);
  ok(p.startsWith('z.'), 'compression is used');
  ok((await decodePayload(p)) === song, 'round trip with unicode');
  ok(p.length < song.length, 'it actually compresses repetitive code');
  ok((await decodePayload('r.' + bytesToB64Url(new TextEncoder().encode('hi')))) === 'hi', 'uncompressed fallback decodes');
  ok((await decodePayload('z.@@@')) === null && (await decodePayload('q.abc')) === null, 'damaged links give null');

  // links
  const base = 'https://example.org/kolacz/';
  const small = await buildShare('bpm(120)\n$A: n("a3")', base);
  ok(small.status === 'full' && small.url!.startsWith(base + '#song=') && small.length === small.url!.length, 'short song: full link');
  ok((await readShareHash(new URL(small.url!).hash)) === 'bpm(120)\n$A: n("a3")', 'link opens the same song');
  ok((await readShareHash('#other')) === null && (await readShareHash('')) === null, 'foreign hashes are ignored');

  // pseudo-random text does not compress, so lengths are predictable
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const noise = (n: number) => Array.from({ length: n }, () => String.fromCharCode(33 + Math.floor(rnd() * 90))).join('');
  const body = '$A: n("' + noise(900).replace(/["\\\/]/g, 'x') + '")\n';
  const withComments = body + '// ' + noise(2500).replace(/\n/g, ' ') + '\n';
  const full = await buildShare(withComments, base, 2500);
  const bare = await buildShare(body, base, 2500);
  ok(bare.status === 'full', `body alone fits (${bare.length})`);
  ok(full.status === 'noComments', `comments pushed it over the limit -> shared without them (${full.status}, ${full.length})`);
  ok((await readShareHash(new URL(full.url!).hash)) === stripComments(withComments), 'the no-comments link carries the code without comments');
  const huge = await buildShare(Array.from({ length: 4 }, () => '$A: n("' + noise(900).replace(/["\\\/]/g, 'x') + '")\n').join(''), base, 2500);
  ok(huge.status === 'tooLong' && huge.url === null && huge.length > 2500, 'still too long -> no link');
  const def = await buildShare('x'.repeat(100000), base);
  ok(def.status === 'full', 'repetitive songs compress very well');

  if (fails) {
    console.error(`${fails} share test(s) failed`);
    process.exit(1);
  }
  console.log('ALL SHARE TESTS PASSED!');
})();
