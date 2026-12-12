"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {defaults, preflight, checkDecoded, readSample, GuardError} = require("./image-guard");
const bytes = s => Buffer.from(s, "latin1");
const parse = (b, options) => preflight(new Blob([b]), options);
const error = code => e => e instanceof GuardError && e.code === code;
const rejects = (b, code, options) => assert.rejects(parse(b, options), error(code));

function png(w = 20, h = 10) {
  const b = Buffer.alloc(33);
  bytes("\x89PNG\r\n\x1a\n\0\0\0\rIHDR").copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  return b;
}

test("finite limits, inclusive boundaries, bounded slice before decode", async () => {
  assert.deepEqual(defaults, {bytes:67108864, edge:16384, pixels:32000000, header:1048576, sample:12582912});
  let total = 0;
  const file = {size:defaults.bytes, slice(start, end) {
    assert.equal(start, total);
    total = end;
    const b = Buffer.alloc(end - start);
    if (!start) png(8000, 4000).copy(b);
    return new Blob([b]);
  }};
  await preflight(file);
  assert.equal(total, defaults.header);
  await assert.rejects(preflight({size:file.size + 1}), error("BYTES"));
  await parse(png(16384, 1));
  await rejects(png(16385, 1), "EDGE");
  await rejects(png(8000, 4001), "PIXELS");
  await rejects(png(0, 10), "CORRUPT");
  await assert.rejects(parse(png(), {bytes:Infinity}), RangeError);
  await rejects(png(), "UNVERIFIABLE", {header:32});
  await rejects(png().subarray(0, 32), "CORRUPT", {header:20});
  const bad = png();
  bad[11] = 12;
  await rejects(bad, "CORRUPT");
});

test("independent decoded validation", () => {
  checkDecoded({width:4000, height:8000});
  for (const width of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => checkDecoded({width, height:10}), error("CORRUPT"));
  assert.throws(() => checkDecoded({width:16385, height:1}), error("EDGE"));
  assert.throws(() => checkDecoded({width:8001, height:4000}), error("PIXELS"));
});

test("sniff PNG despite JPEG labels, refuse SVG and ftyp", async () => {
  assert.equal((await preflight(new File([png()], "a.jpg", {type:"image/jpeg"}))).format, "PNG");
  await assert.rejects(preflight(new File([png()], "a.svgz")), error("UNSUPPORTED"));
  await assert.rejects(preflight(new Blob([png()], {type:"image/svg+xml"})), error("UNSUPPORTED"));
  for (const s of ["<svg/>", "xxxxftypavif", "xxxxftypheic", "xxxxftypabcd", "broken"])
    await rejects(bytes(s), "UNSUPPORTED");
});

function tiff(order, entries, next = 0) {
  const b = Buffer.alloc(14 + entries.length * 12);
  const endian = order === "II" ? "LE" : "BE";
  const short = b["writeUInt16" + endian].bind(b);
  const long = b["writeUInt32" + endian].bind(b);
  b.write(order);
  short(42, 2);
  long(8, 4);
  short(entries.length, 8);
  entries.forEach(([tag, type, value, count = 1], i) => {
    const p = 10 + i * 12;
    short(tag, p);
    short(type, p + 2);
    long(count, p + 4);
    (type === 3 ? short : long)(value, p + 8);
  });
  long(next, b.length - 4);
  return b;
}
const dims = [[256, 3, 20], [257, 4, 10]];
test("classic TIFF single IFD only, scalar dimensions", async () => {
  for (const order of ["II", "MM"]) {
    assert.deepEqual(await parse(tiff(order, dims)), {format:"TIFF", width:20, height:10, orientation:1});
    await rejects(tiff(order, dims, 88), "UNVERIFIABLE");
    await rejects(tiff(order, [...dims, dims[0]]), "UNVERIFIABLE");
    await rejects(tiff(order, [...dims, [330, 4, 80]]), "UNVERIFIABLE");
    await parse(tiff(order, [...dims, [259, 3, 5]]));
    for (const entry of [[259,3,6], [259,3,7], [259,4,1], [513,4,50], [347,4,100], [322,4,80]])
      await rejects(tiff(order, [...dims, entry]), "UNVERIFIABLE");
    await rejects(tiff(order, [dims[0], [257, 3, 10, 2]]), "UNVERIFIABLE");
    await rejects(tiff(order, dims).subarray(0, 36), "CORRUPT");
  }
  await rejects(bytes("II+\0xxxx"), "UNVERIFIABLE");
});

function jpeg(order, orientation) {
  const exif = tiff(order, [[274, 3, orientation]]);
  return Buffer.concat([Buffer.from([255,216,255,225,0,8 + exif.length]), bytes("Exif\0\0"), exif,
    Buffer.from([255,194,0,11,8,0,10,0,20,1,1,17,0, 255,218,0,8,1,1,0,0,0,0])]);
}
test("JPEG APP1 orientation, segment and SOF bounds", async () => {
  for (const order of ["II", "MM"]) {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const {width, height} = await parse(jpeg(order, orientation));
      assert.deepEqual([width, height], orientation >= 5 ? [10,20] : [20,10]);
    }
    await rejects(jpeg(order, 9), "CORRUPT");
  }
  const b = jpeg("II", 1);
  await rejects(b, "UNVERIFIABLE", {header:30});
  await rejects(b.subarray(0, 32), "CORRUPT", {header:30});
  b[41] = 10;
  await rejects(b, "CORRUPT");
  b[5] = 33;
  await rejects(b, "CORRUPT");
  b[5] = 1;
  await rejects(b, "CORRUPT");
});

function bmp(dib) {
  const b = Buffer.alloc(14 + dib);
  b.write("BM");
  b.writeUInt32LE(dib, 14);
  b.writeInt32LE(20, 18);
  if (dib === 12) b.writeUInt16LE(10, 20);
  else b.writeInt32LE(-10, 22);
  return b;
}
const screen = bytes("GIF89a\x14\0\n\0\x80\0\0\0\0\0\xff\xff\xff");
const frame = Buffer.from([44,19,0,9,0,1,0,1,0,0,2,2,68,1,0]);
const trailer = bytes(";");
test("GIF checks all rectangles, palettes, extensions and trailer", async () => {
  const loop = bytes("!\xff\x0bNETSCAPE2.0\x03\x01\0\0\0");
  const control = Buffer.from([33,249,4,4,10,0,0,0]);
  const local = Buffer.concat([frame.subarray(0,9), Buffer.from([128]), screen.subarray(13), frame.subarray(10)]);
  const gif = Buffer.concat([screen, loop, control, frame, bytes("!\xfe\x01x\0"), control, local, trailer]);
  assert.equal((await parse(gif)).width, 20);
  for (let i = 3; i < gif.length; i++) await rejects(gif.subarray(0,i), "CORRUPT");
  await rejects(gif, "UNVERIFIABLE", {header:gif.length - 1});
  await rejects(Buffer.concat([screen, trailer]), "CORRUPT");
  for (const [index, value] of [[1,20],[3,10],[5,21],[7,11],[5,0],[10,9],[11,0],[11,255],[14,1]]) {
    const bad = Buffer.from(frame);
    bad[index] = value;
    await rejects(Buffer.concat([screen, frame, bad, trailer]), "CORRUPT");
  }
  for (const ext of ["!\xf9\x03", "!\xff\x0a", "!\xfe\xff", "!\xf9\x04\0\0\0\0\x01"])
    await rejects(Buffer.concat([screen, bytes(ext), frame, trailer]), "CORRUPT");
  await rejects(Buffer.concat([screen, bytes("!\x01"), frame, trailer]), "UNVERIFIABLE");
  await rejects(bytes("GIF88a"), "CORRUPT");
});

test("GIF batches thousands of sub-blocks and refuses exhausted budgets", async () => {
  const comment = Buffer.alloc(255 * 256, 255);
  const b = Buffer.concat([screen, bytes("!\xfe"), ...Array(16).fill(comment), bytes("\0"), frame, trailer]);
  let reads = 0;
  await preflight({size:b.length, slice(start, end) {
    reads++;
    return new Blob([b.subarray(start, end)]);
  }});
  assert.equal(reads, 2);
  await rejects(b, "UNVERIFIABLE", {header:65536});
});

test("BMP core / signed Windows DIB", async () => {
  for (const n of [12,40,52,56,108,124]) assert.equal((await parse(bmp(n))).height, 10);
  await rejects(bmp(64), "UNVERIFIABLE");
  await rejects(bmp(40).subarray(0, 26), "CORRUPT");
});

function chunk(name, payload) {
  const b = Buffer.alloc(8 + payload.length + payload.length % 2);
  b.write(name);
  b.writeUInt32LE(payload.length, 4);
  b.set(payload, 8);
  return b;
}
function webp(...chunks) {
  const b = Buffer.concat([bytes("RIFF    WEBP"), ...chunks]);
  b.writeUInt32LE(b.length - 8, 4);
  return b;
}
test("WebP canvas, lossy and lossless payloads, RIFF and padding bounds", async () => {
  const x = chunk("VP8X", [0,0,0,0,19,0,0,9,0,0]);
  const lossy = chunk("VP8 ", [0,0,0,157,1,42,20,0,10,0]);
  const lossless = chunk("VP8L", [47,19,64,2,0]);
  for (const frame of [lossy, lossless]) {
    assert.equal((await parse(webp(frame))).width, 20);
    assert.equal((await parse(webp(x, frame))).height, 10);
    await rejects(webp(x, frame).subarray(0, -1), "CORRUPT");
  }
  await rejects(webp(lossless.subarray(0, -1)), "CORRUPT");
  await rejects(webp(x), "CORRUPT");
  await rejects(webp(x, chunk("ANMF", [])), "UNVERIFIABLE");
  await rejects(webp(x, chunk("VP8L", [47])), "CORRUPT");
  lossy[14] = 21;
  await rejects(webp(x, lossy), "CORRUPT");
  lossy.writeUInt16LE(9000, 14);
  lossy.writeUInt16LE(9000, 16);
  await rejects(webp(x, lossy), "PIXELS");
});

test("large static WebP skips image data to inspect EXIF and XMP within budget", async () => {
  const x = chunk("VP8X", [28,0,0,0,255,7,0,255,3,0]);
  // 2048 x 1024 VP8L, four literal bits per pixel, least significant bit first.
  const payload = Buffer.alloc(12 + 2048 * 1024 / 2);
  payload[0] = 47;
  payload.writeUInt32LE(2047 | (1023 << 14) | (1 << 28), 1);
  let bit = 40 + 3; // no transforms, color cache or spatial Huffman map
  function put(value, count) {
    for (let i = 0; i < count; i++, bit++)
      payload[bit >> 3] |= ((value >> i) & 1) << (bit & 7);
  }
  for (let i = 0; i < 4; i++) {
    put(3, 4); // simple two-symbol tree, first symbol 0
    put(255, 8);
  }
  put(1, 4); // single distance symbol 0
  payload.fill(0x40, 12); // alternating transparent and opaque black
  const image = chunk("VP8L", payload);
  const exif = chunk("EXIF", tiff("II", [[274,3,1]]));
  const xmp = chunk("XMP ", bytes("<x:xmpmeta xmlns:x='adobe:ns:meta/'/>"));
  const b = webp(x, image, exif, xmp);
  let reads = 0, total = 0;
  const file = {size:b.length, slice(start, end) {
    reads++;
    total += end - start;
    return new Blob([b.subarray(start, end)]);
  }};
  assert.equal((await preflight(file)).width, 2048);
  assert.ok(reads <= 4 && total <= defaults.header);
  await rejects(b, "UNVERIFIABLE", {header:4096});
  await rejects(webp(x, image, chunk("ANMF", [])), "UNVERIFIABLE");
  await rejects(webp(x, image, chunk("VP8L", [47,19,64,2,0])), "UNVERIFIABLE");
  await rejects(webp(x, image, Buffer.alloc(6)), "CORRUPT");
  const badPad = chunk("XMP ", [1]);
  badPad[9] = 1;
  await rejects(webp(x, image, exif, badPad), "CORRUPT");
  for (const c of [image, exif, xmp]) {
    const bad = Buffer.from(b);
    bad.writeUInt32LE(0xffffffff, b.indexOf(c) + 4);
    await rejects(bad, "CORRUPT");
  }
});

test("sample cap checks early hints and actual bytes, cancels live streams", async () => {
  const signal = new AbortController().signal;
  for (const length of [null, "1", "5"]) {
    let cancelled = false;
    const body = new ReadableStream({
      start(c) {
        if (length !== "5") {
          c.enqueue(new Uint8Array(3));
          c.enqueue(new Uint8Array(2));
        }
      },
      cancel() { cancelled = true; }
    });
    const headers = length ? {"Content-Length":length} : {};
    await assert.rejects(readSample(new Response(body, {headers}), signal, {sample:4}), error("SAMPLE_BYTES"));
    assert.ok(cancelled);
    assert.ok(!body.locked);
  }
  const blob = await readSample(new Response(png()), signal, {sample:33});
  assert.equal((await preflight(blob)).format, "PNG");
  const big = Buffer.alloc(70000, 42);
  const streamed = await readSample(new Response(big, {headers:{"Content-Length":"3"}}), signal);
  assert.deepEqual(Buffer.from(await streamed.arrayBuffer()), big);
  await assert.rejects(readSample(new Response(null), signal), error("UNVERIFIABLE"));
});

test("abort cancels pending sample read", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const body = new ReadableStream({cancel() { cancelled = true; }});
  const pending = readSample(new Response(body), controller.signal);
  controller.abort();
  await assert.rejects(pending, {name:"AbortError"});
  assert.ok(cancelled);
});

test("classic scripts guard sample decode and close oversized or stale results before probing", async () => {
  const vm = require("node:vm");
  const {readFileSync} = require("node:fs");
  let source = png(20000, 1), decoded = 0, closed = 0;
  const controller = new AbortController();
  const context = vm.createContext({
    Blob, Uint8Array,
    fetch:async () => new Response(source, {headers:{"Content-Type":"image/jpeg"}}),
    createImageBitmap:async (blob, options) => {
      assert.equal(options.imageOrientation, "from-image");
      if (++decoded === 2) controller.abort();
      return {width:decoded === 1 ? 20000 : 20, height:10, close() { closed++; }};
    }
  });
  for (const script of ["image-guard.js", "sample.js"])
    vm.runInContext(readFileSync(require.resolve("./" + script), "utf8"), context);
  const load = () => context.fetchSample({id:"fixture"}, controller.signal);
  await assert.rejects(load(), {code:"EDGE"});
  assert.equal(decoded, 0);
  source = png();
  await assert.rejects(load(), {code:"EDGE"});
  await assert.rejects(load(), {name:"AbortError"});
  assert.equal(closed, 2);
});
