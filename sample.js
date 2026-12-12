"use strict";

const samples = {
  portrait: {label:"人像肤色", id:"photo-1500648767791-00dcc994a43e"},
  sunset: {label:"日落街景", id:"photo-1788376232072-89c763e06919"},
  night: {label:"暗调夜景", id:"photo-1601042879364-f3947d3f9c16"}
};

async function fetchSample(sample, signal) {
  const url = "https://images.unsplash.com/" + sample.id + "?fm=jpg&fit=max&w=1800&h=1800&q=85";
  const response = await fetch(url, {
    mode:"cors", credentials:"omit", referrerPolicy:"no-referrer", redirect:"error", signal
  });
  if (!response.ok) throw Error("样片不可用");
  const blob = await ImageGuard.readSample(response, signal);
  await ImageGuard.preflight(blob);
  signal.throwIfAborted();
  let bitmap;
  try { bitmap = await createImageBitmap(blob, {imageOrientation:"from-image"}); }
  catch { throw new ImageGuard.GuardError("DECODE", "样片解码失败。"); }
  try {
    signal.throwIfAborted();
    ImageGuard.checkDecoded(bitmap);
    // Probe on a disposable surface before drawing into any shared canvas.
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    const ctx = probe.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, 1, 1);
    ctx.getImageData(0, 0, 1, 1);
    return bitmap;
  } catch (error) {
    bitmap.close();
    throw error;
  }
}

function testChart() {
  const canvas = document.createElement("canvas");
  canvas.width = 1800;
  canvas.height = 1200;
  const ctx = canvas.getContext("2d");
  function block(x, y, w, h, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }
  function ramp(gradient, colors) {
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }
  function caption(x, y, text) {
    ctx.fillStyle = "#c0c2c4";
    ctx.font = "500 23px monospace";
    ctx.fillText(text, x, y);
  }
  block(0, 0, 1800, 1200, "#17191c");
  caption(84, 94, "01   /   COLOR STUDY                                    24");
  caption(1194, 94, "02   /   MIXED LIGHT");
  const colors = [
    "#774737", "#ca886a", "#f2c4a4", "#99623d", "#657547", "#52968b",
    "#638aba", "#425679", "#8873a3", "#ae5269", "#ef8e39", "#a6bf54",
    "#294ca8", "#309559", "#c53738", "#f2cd37", "#bf4284", "#1a9ebd",
    "#f8f8f8", "#c9c9c9", "#999999", "#696969", "#414141", "#202020"
  ];
  colors.forEach((color, i) => {
    block(84 + i % 6 * 180, 136 + Math.floor(i / 6) * 180, 164, 164, color);
  });

  // Shade a curved surface with opposing soft lights and narrow highlights.
  const light = ctx.createImageData(522, 704);
  for (let y = 0; y < light.height; y++) {
    const v = y / light.height;
    for (let x = 0; x < light.width; x++) {
      const u = x / light.width;
      const angle = 5.6 * (u - .5) + 1.8 * (v - .5);
      const warm = Math.max(0, Math.cos(angle + 1.2)) * Math.exp(-3 * (v - .22) ** 2);
      const cool = Math.max(0, Math.cos(angle - 1.2)) * Math.exp(-3 * (v - .78) ** 2);
      const sheen = 108 * (warm ** 12 + cool ** 12);
      const i = (y * light.width + x) * 4;
      light.data[i] = 17 + 222 * warm + 47 * cool + sheen;
      light.data[i+1] = 16 + 130 * warm + 143 * cool + sheen;
      light.data[i+2] = 24 + 58 * warm + 212 * cool + sheen;
      light.data[i+3] = 255;
    }
  }
  ctx.putImageData(light, 1194, 136);

  caption(84, 918, "03   /   HIGHLIGHTS TO BLACK");
  caption(1194, 918, "04   /   SHADOW TOE");
  block(84, 958, 1064, 72, ramp(ctx.createLinearGradient(84, 0, 1148, 0), ["#fff", "#000"]));
  block(84, 1044, 1064, 72, ramp(ctx.createLinearGradient(84, 0, 1148, 0),
    ["#fff9e9", "#dda47b", "#656483", "#203153", "#020407"]));
  [0, 4, 8, 12, 18, 26, 36, 48, 64].forEach((n, i) => {
    block(1194 + i * 58, 958, 58, 112, "rgb(" + [n,n,n] + ")");
    caption(1208 + i * 58, 1110, String(n).padStart(2, "0"));
  });

  // One fixed monochrome noise field, baked into the original pixels.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let seed = 4711;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = Math.round((seed / 4294967296 - .5) * 5);
    for (let k = i; k < i + 3; k++) pixels.data[k] += grain;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
