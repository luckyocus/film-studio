"use strict";

// Mutates sRGB bytes. Alpha is deliberately left untouched.
function gradePixels(bytes, look, percent) {
  const mix = Math.max(0, Math.min(100, percent)) / 100;
  if (mix === 0) return bytes;
  for (let i = 0; i < bytes.length; i += 4) {
    const r = bytes[i], g = bytes[i + 1], b = bytes[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let red, green, blue;
    if (look === "silver") {
      red = green = blue = (y - 128) * 1.18 + 130;
    } else if (look === "cool") {
      red = (r * 0.85 + y * 0.15 - 128) * 1.09 + 119;
      green = (g * 0.86 + y * 0.14 - 128) * 1.03 + 131;
      blue = b * 0.88 + y * 0.12 + 13;
    } else {
      red = r * 0.97 + 17;
      green = g * 0.94 + 10;
      blue = b * 0.84 + 8;
    }
    bytes[i] = r + (Math.min(255, Math.max(0, red)) - r) * mix;
    bytes[i + 1] = g + (Math.min(255, Math.max(0, green)) - g) * mix;
    bytes[i + 2] = b + (Math.min(255, Math.max(0, blue)) - b) * mix;
  }
  return bytes;
}
if (typeof module !== "undefined") module.exports = gradePixels;
