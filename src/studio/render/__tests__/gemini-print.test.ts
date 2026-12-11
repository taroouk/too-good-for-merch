// file: src/studio/render/__tests__/gemini-print.test.ts
import assert from "node:assert/strict";
import sharp from "sharp";
import { MAX_THUMBNAIL_DIFFERENCE, printRegion, printWasPreserved, relativeRect, spliceRefined } from "../gemini-print";
import { runSuite } from "./test-harness";

async function shirt(textLeft: number, extra = 0) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#f4f4f4"/><rect x="${textLeft}" y="150" width="200" height="${60 + extra}" fill="#000"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export async function runAll() {
  return runSuite("gemini-print", {
    "printRegion is the union of the frames plus a margin, clamped to the image"() {
      const r = printRegion([{ left: 100, top: 100, width: 200, height: 100 }], 1000, 1000, 0.1);
      assert.deepEqual(r, { left: 80, top: 90, width: 240, height: 120 });
      const edge = printRegion([{ left: 0, top: 0, width: 50, height: 50 }, { left: 900, top: 900, width: 100, height: 100 }], 1000, 1000, 0.1);
      assert.equal(edge.left, 0);
      assert.equal(edge.top, 0);
      assert.equal(edge.left + edge.width, 1000);
      assert.equal(edge.top + edge.height, 1000);
    },

    "relativeRect expresses an inner rect in the outer rect's own pixels"() {
      assert.deepEqual(relativeRect({ left: 100, top: 50, width: 300, height: 300 }, { left: 120, top: 80, width: 100, height: 100 }), { left: 20, top: 30, width: 100, height: 100 });
    },

    async "an unchanged print passes the check"() {
      const a = await shirt(100);
      const res = await printWasPreserved(a, a);
      assert.ok(res.ok, JSON.stringify(res));
      assert.ok(res.difference <= MAX_THUMBNAIL_DIFFERENCE);
    },

    async "a print that moved is rejected"() {
      const res = await printWasPreserved(await shirt(20), await shirt(190));
      assert.equal(res.ok, false, JSON.stringify(res));
    },

    async "a print that vanished is rejected"() {
      const blank = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#f4f4f4" } }).png().toBuffer();
      const res = await printWasPreserved(await shirt(100), blank);
      assert.equal(res.ok, false, JSON.stringify(res));
    },

    async "spliceRefined changes only the region and leaves every pixel outside it identical"() {
      const base = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#808080" } }).png().toBuffer();
      const refined = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ff0000" } }).png().toBuffer();
      const out = await spliceRefined(base, refined, { left: 50, top: 50, width: 100, height: 100 });
      const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const px = (x: number, y: number) => [data[(y * info.width + x) * info.channels], data[(y * info.width + x) * info.channels + 1], data[(y * info.width + x) * info.channels + 2]];
      assert.deepEqual(px(10, 10), [128, 128, 128]);
      assert.deepEqual(px(149 + 20, 100), [128, 128, 128]);
      const centre = px(100, 100);
      assert.ok(centre[0] > 240 && centre[1] < 20, `centre should be the refined colour, got ${centre}`);
    },
  });
}
