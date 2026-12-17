const { test } = require('node:test');
const assert = require('node:assert/strict');
const luminance = (hex) =>
  hex
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
test('logo palettes preserve dominant colours and ignore transparent and paper backgrounds', async () => {
  const { logoPalettes } = await import('../dist/brand-palettes.mjs');
  const pixels = [
    ...Array(200).fill([255, 255, 255, 255]),
    ...Array(500).fill([255, 0, 0, 0]),
    ...Array(20).fill([24, 100, 75, 255]),
    ...Array(5).fill([196, 149, 44, 255]),
  ].flat();
  const palettes = logoPalettes(pixels);
  assert.equal(palettes.length, 3);
  assert.equal(palettes[0].primaryColour, '#18644b');
  assert.equal(palettes[0].accentColour, '#c4952c');
  assert.notEqual(palettes[1].accentColour, palettes[0].accentColour);
  for (const p of [
    ...palettes,
    ...logoPalettes([0, 0, 0, 255]),
    ...logoPalettes([]),
  ])
    for (const field of ['primaryColour', 'accentColour'])
      assert.match(p[field], /^#[a-f0-9]{6}$/);
});
test('automatic button ink has at least 4.5:1 contrast across the RGB colour cube', async () => {
  const { contrastInk } = await import('../dist/organisation-branding.js');
  for (let r = 0; r <= 255; r += 17)
    for (let g = 0; g <= 255; g += 17)
      for (let b = 0; b <= 255; b += 17) {
        const colour =
            '#' +
            [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''),
          l = luminance(colour),
          ink = luminance(contrastInk(colour)),
          ratio = (Math.max(l, ink) + 0.05) / (Math.min(l, ink) + 0.05);
        assert.ok(ratio >= 4.5, colour);
      }
});
