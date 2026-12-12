const test = require("node:test");
const assert = require("node:assert/strict");
const grade = require("./grade.js");
const sample = [10, 90, 230, 0, 230, 120, 20, 115, 255, 0, 0, 255];
const render = (look, strength) => grade(Uint8ClampedArray.from(sample), look, strength);

for (const look of ["warm", "cool", "silver"]) {
  test(look + " retains exact source bytes at zero and alpha at all strengths", () => {
    assert.deepEqual([...render(look, 0)], sample);
    for (const n of [1, 30, 70, 100]) {
      assert.deepEqual([...render(look, n)].filter((_, i) => i % 4 === 3), [0, 115, 255]);
    }
  });
  test(look + " interpolates each channel with bounded rounding", () => {
    const half = render(look, 50), full = render(look, 100);
    half.forEach((v, i) => assert.ok(Math.abs(v - (sample[i] + full[i]) / 2) <= 1));
  });
}
test("distinct palette directions and neutral silver", () => {
  const gray = () => Uint8ClampedArray.of(128, 128, 128, 255);
  const warm = grade(gray(), "warm", 100), cool = grade(gray(), "cool", 100);
  assert.ok(warm[0] > warm[2] && cool[2] > cool[0]);
  const mono = render("silver", 100);
  for (let i = 0; i < mono.length; i += 4) assert.ok(mono[i] === mono[i+1] && mono[i] === mono[i+2]);
});
