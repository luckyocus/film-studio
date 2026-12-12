"use strict";

const ImageGuard = (() => {
  const MiB = 1024 * 1024;
  const defaults = Object.freeze({
    bytes:64 * MiB, pixels:32000000, edge:16384, header:MiB, sample:12 * MiB
  });
  class GuardError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "GuardError";
      this.code = code;
    }
  }
  function fail(code, message) { throw new GuardError(code, message); }
  function corrupt() { fail("CORRUPT", "图片头损坏或文件不完整。"); }
  function uncertain() { fail("UNVERIFIABLE", "无法在支持的格式变体和文件头读取范围内确认图片尺寸。"); }
  function unsupported() { fail("UNSUPPORTED", "不支持此图片格式，请尝试 JPG 或 PNG。"); }
  const positive = n => Number.isSafeInteger(n) && n > 0;
  function limits(options) {
    const result = {...defaults, ...options};
    if (!Object.values(result).every(positive)) throw new RangeError("图片限制必须为正安全整数。");
    return result;
  }
  function dimensions(width, height, max) {
    if (!positive(width) || !positive(height)) corrupt();
    if (Math.max(width, height) > max.edge) fail("EDGE", "图片单边超过 " + max.edge + " 像素。");
    if (width > Math.floor(max.pixels / height)) fail("PIXELS", "图片总像素超过 " + max.pixels + "。");
    return {width, height};
  }
  function checkDecoded(bitmap, options) {
    return dimensions(bitmap.width, bitmap.height, limits(options));
  }

  function inspect(buffer, blob, max) {
    const size = blob.size;
    let data = new DataView(buffer), start = 0;
    // Check the enclosing file/segment first. A missing prefix byte alone is inconclusive.
    function need(offset, length, end = size) {
      if (offset + length > end) corrupt();
      if (offset < start || offset + length > start + data.byteLength) uncertain();
    }
    function str(p, n) {
      need(p, n);
      return String.fromCharCode(...new Uint8Array(data.buffer, p - start, n));
    }
    const byte = p => data.getUint8(p - start);
    const u16 = (p, le = false) => data.getUint16(p - start, le);
    const u32 = (p, le = false) => data.getUint32(p - start, le);
    const result = (format, w, h, orientation = 1) => ({
      format, orientation, ...dimensions(orientation >= 5 ? h : w, orientation >= 5 ? w : h, max)
    });

    function tiff(base, end, exif) {
      need(base, 8, end);
      const order = str(base, 2);
      if (order !== "II" && order !== "MM") corrupt();
      const le = order === "II";
      if (u16(base + 2, le) !== 42) uncertain();
      const p = base + u32(base + 4, le);
      if (p < base + 8 || (p - base) % 2) corrupt();
      need(p, 2, end);
      const count = u16(p, le);
      need(p + 2, count * 12 + 4, end);
      if (!exif && u32(p + 2 + count * 12, le)) uncertain();
      const tags = new Map();
      for (let i = p + 2; i < p + 2 + count * 12; i += 12) {
        const tag = u16(i, le);
        // Refuse tiles, SubIFDs and embedded JPEG streams with independent dimensions.
        if (!exif && (tag === 330 || tag === 347 || (tag >= 322 && tag <= 325) ||
            (tag >= 512 && tag <= 521))) uncertain();
        if (tag !== 274 && (exif || ![256, 257, 259].includes(tag))) continue;
        const type = u16(i + 2, le);
        if (tags.has(tag) || u32(i + 4, le) !== 1 ||
            (type !== 3 && (type !== 4 || tag === 274 || tag === 259))) uncertain();
        tags.set(tag, type === 3 ? u16(i + 8, le) : u32(i + 8, le));
      }
      const orientation = tags.get(274) ?? 1;
      if (orientation < 1 || orientation > 8) corrupt();
      if (exif) return orientation;
      // Uncompressed, LZW, Deflate and PackBits only.
      if (![1, 5, 8, 32773, 32946].includes(tags.get(259) ?? 1)) uncertain();
      if (!tags.has(256) || !tags.has(257)) uncertain();
      return result("TIFF", tags.get(256), tags.get(257), orientation);
    }

    function jpeg() {
      let p = 2, width, height, orientation;
      while (true) {
        need(p, 1);
        if (byte(p++) !== 255) corrupt();
        while (true) {
          need(p, 1);
          if (byte(p) !== 255) break;
          p++;
        }
        const marker = byte(p++);
        if (!marker || (marker >= 0xd0 && marker <= 0xd9)) corrupt();
        if (marker === 1) continue;
        need(p, 2);
        const len = u16(p);
        if (len < 2) corrupt();
        need(p, len);
        if (marker === 0xda) {
          if (!width || len < 8 || len !== 6 + 2 * byte(p + 2)) corrupt();
          return result("JPEG", width, height, orientation);
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          if (width || marker > 0xc2) uncertain();
          if (len < 11 || len !== 8 + 3 * byte(p + 7)) corrupt();
          height = u16(p + 3);
          width = u16(p + 5);
          dimensions(width, height, max);
        }
        if (marker === 0xe1 && len >= 8 && str(p + 2, 6) === "Exif\0\0") {
          if (orientation) uncertain();
          orientation = tiff(p + 8, p + len, true);
        }
        p += len;
      }
    }

    async function webp() {
      need(0, 12);
      if (str(8, 4) !== "WEBP") unsupported();
      const end = u32(4, true) + 8;
      if (end !== size || end % 2) corrupt();
      const u24 = p => u16(p, true) + byte(p + 2) * 65536;
      let canvas, frame, remaining = max.header - data.byteLength;
      async function range(p, length) {
        if (p + length <= start + data.byteLength) return;
        if (length > remaining) uncertain();
        data = new DataView(await blob.slice(p, p + length).arrayBuffer());
        start = p;
        remaining -= length;
        need(p, length);
      }
      const seen = new Set();
      for (let p = 12; p < end;) {
        if (end - p < 8) corrupt();
        // Unique chunk types bound sparse reads even for adversarial files.
        await range(p, 8);
        const kind = str(p, 4), n = u32(p + 4, true);
        p += 8;
        const next = p + n + n % 2;
        if (next > end) corrupt();
        if (seen.has(kind)) uncertain();
        seen.add(kind);
        if (kind === "VP8X") {
          if (p !== 20 || n !== 10) corrupt();
          await range(p, 10);
          if ((byte(p) & 0xc3) || u24(p + 1)) uncertain();
          canvas = result("WebP", u24(p + 4) + 1, u24(p + 7) + 1);
        } else if (kind === "VP8 " || kind === "VP8L") {
          if (frame) uncertain();
          if (kind === "VP8 ") {
            if (n < 10) corrupt();
            await range(p, 10);
            if ((byte(p) & 1) || str(p + 3, 3) !== "\x9d\x01\x2a") corrupt();
            frame = result("WebP", u16(p + 6, true) & 16383, u16(p + 8, true) & 16383);
          } else {
            if (n < 5) corrupt();
            await range(p, 5);
            const bits = u32(p + 1, true);
            if (byte(p) !== 47 || bits >>> 29) corrupt();
            frame = result("WebP", (bits & 16383) + 1, ((bits >>> 14) & 16383) + 1);
          }
          if (canvas && (canvas.width !== frame.width || canvas.height !== frame.height)) corrupt();
        } else if (!["ALPH", "ICCP", "EXIF", "XMP "].includes(kind)) uncertain();
        if (n % 2) {
          await range(p + n, 1);
          if (byte(p + n)) corrupt();
        }
        p = next;
      }
      if (!frame) corrupt();
      return frame;
    }

    function gif() {
      need(0, 13);
      const screen = result("GIF", u16(6, true), u16(8, true));
      const global = byte(10);
      let p = 13, frame = false, control = false;
      function skip(n) {
        need(p, n);
        p += n;
      }
      function read() {
        skip(1);
        return byte(p - 1);
      }
      function palette(flags) {
        if (flags & 128) skip(6 << (flags & 7));
      }
      // Sub-blocks are at most 255 bytes. Walk one bounded prefix synchronously
      // and refuse GIFs whose complete block chain cannot be verified within it.
      function blocks(required) {
        let n = read();
        if (required && !n) corrupt();
        while (n) {
          skip(n);
          n = read();
        }
      }
      palette(global);
      while (true) {
        const marker = read();
        if (marker === 0x3b) {
          if (!frame || control || p !== size) corrupt();
          return screen;
        }
        if (marker === 0x21) {
          const label = read();
          if (label === 0xf9) {
            if (control || read() !== 4) corrupt();
            const flags = read();
            if (flags & 0xe0 || (flags & 28) > 12) uncertain();
            skip(3);
            if (read() !== 0) corrupt();
            control = true;
          } else if (label === 0xff || label === 0xfe) {
            if (label === 0xff) {
              if (read() !== 11) corrupt();
              skip(11);
            }
            blocks(false);
          } else uncertain(); // Plain text and unknown rendering extensions.
          continue;
        }
        if (marker !== 0x2c) corrupt();
        need(p, 9);
        const w = u16(p + 4, true), h = u16(p + 6, true);
        if (!w || !h || u16(p, true) + w > screen.width ||
            u16(p + 2, true) + h > screen.height) corrupt();
        const flags = byte(p + 8);
        p += 9;
        if (flags & 24 || !((flags | global) & 128)) uncertain();
        palette(flags);
        const codeSize = read();
        if (codeSize < 2 || codeSize > 8) corrupt();
        blocks(true);
        frame = true;
        control = false;
      }
    }

    const magic = str(0, 2);
    if (magic === "\xff\xd8") return jpeg();
    if (magic === "II" || magic === "MM") return tiff(0, size, false);
    if (magic === "RI" && str(0, 4) === "RIFF") return webp();
    if (magic === "\x89P") {
      need(0, 33);
      if (str(0, 8) !== "\x89PNG\r\n\x1a\n" || u32(8) !== 13 || str(12, 4) !== "IHDR") corrupt();
      return result("PNG", u32(16), u32(20));
    }
    if (magic === "GI" && str(0, 3) === "GIF") {
      if (!/^GIF8[79]a$/.test(str(0, 6))) corrupt();
      return gif();
    }
    if (magic === "BM") {
      need(0, 18);
      const dib = u32(14, true);
      if (![12, 40, 52, 56, 108, 124].includes(dib)) uncertain();
      need(14, dib);
      if (dib === 12) return result("BMP", u16(18, true), u16(20, true));
      if (![0, 1, 2, 3, 6].includes(u32(30, true))) uncertain();
      return result("BMP", data.getInt32(18, true), Math.abs(data.getInt32(22, true)));
    }
    unsupported();
  }

  async function preflight(blob, options) {
    const max = limits(options);
    if (/svg/i.test(blob.type) || /\.svgz?$/i.test(blob.name)) unsupported();
    if (blob.size > max.bytes) fail("BYTES", "图片文件超过 " + max.bytes / MiB + " MiB。");
    if (!positive(blob.size)) corrupt();
    const end = Math.min(blob.size, max.header);
    // Reserve most of the header budget for sparse RIFF reads.
    const initial = Math.min(end, 4096);
    const first = await blob.slice(0, initial).arrayBuffer();
    if (first.byteLength !== initial) corrupt();
    if (first.byteLength === end || (first.byteLength >= 4 && new DataView(first).getUint32(0) === 0x52494646))
      return inspect(first, blob, max);
    const prefix = new Uint8Array(end);
    prefix.set(new Uint8Array(first));
    const rest = await blob.slice(initial, end).arrayBuffer();
    if (rest.byteLength !== end - initial) corrupt();
    prefix.set(new Uint8Array(rest), initial);
    return inspect(prefix.buffer, blob, max);
  }

  async function readSample(response, signal, options) {
    const max = limits(options).sample;
    if (!response.body?.getReader) uncertain();
    const reader = response.body.getReader();
    let cancelled = false;
    function cancel() {
      if (!cancelled) reader.cancel().catch(() => {});
      cancelled = true;
    }
    signal.addEventListener("abort", cancel, {once:true});
    function check(n) {
      if (n > max) fail("SAMPLE_BYTES", "样片超过 " + max / MiB + " MiB。");
    }
    try {
      signal.throwIfAborted();
      check(Number(response.headers.get("Content-Length")));
      // Coalesce small chunks so even one-byte reads have bounded storage overhead.
      const parts = [];
      const block = 65536;
      let total = 0;
      while (true) {
        const {done, value} = await reader.read();
        signal.throwIfAborted();
        if (done) {
          if (total % block) parts[parts.length - 1] = parts.at(-1).subarray(0, total % block);
          return new Blob(parts, {type:response.headers.get("Content-Type") || ""});
        }
        check(total + value.byteLength);
        for (let i = 0; i < value.byteLength;) {
          const offset = total % block;
          if (!offset) parts.push(new Uint8Array(Math.min(block, max - total)));
          const n = Math.min(block - offset, value.byteLength - i);
          parts.at(-1).set(value.subarray(i, i + n), offset);
          i += n;
          total += n;
        }
      }
    } catch (error) {
      cancel();
      throw error;
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
  }
  return {defaults, GuardError, preflight, checkDecoded, readSample};
})();

if (typeof module !== "undefined" && module.exports) module.exports = ImageGuard;
