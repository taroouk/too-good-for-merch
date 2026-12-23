// file: src/actions/__tests__/admin-guard.test.ts
// Static guard: every function a "use server" admin file exports is a public HTTP endpoint (a crafted request can call it even when no
// page does), so each one must authorise the caller FIRST -- before it reads the form or touches the database.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runSuite } from "../../testing/test-harness";

const dir = path.resolve(__dirname, "../../../src/actions");

export async function runAll() {
  const files = fs.readdirSync(dir).filter((f) => /^admin-.*\.ts$/.test(f));
  const tests: Record<string, () => void> = {
    "there are admin action files to check"() {
      assert.ok(files.length >= 8, `found ${files.length}`);
    },
  };
  for (const file of files) {
    tests[`${file}: every exported action calls requireAdmin() / requireStaff() before anything else`] = () => {
      const source = fs.readFileSync(path.join(dir, file), "utf8");
      assert.ok(/^"use server";/m.test(source), "is a use-server file");
      const exports = [...source.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\s*\n([\s\S]*?)\n/g)];
      assert.ok(exports.length > 0, "exports at least one action");
      for (const match of exports) {
        assert.match(match[2], /requireAdmin\(|requireAdminOrRedirect\(|requireStaff\(/, `${match[1]} must start by authorising the admin (first statement: ${match[2].trim()})`);
      }
    };
  }
  // The panel layout is NOT re-run when someone navigates inside it, so a page that relies on it alone serves its data to any signed-in
  // customer who replays that request. Every page must authorise the request itself, before it reads anything.
  const panel = path.resolve(__dirname, "../../../app/admin/(panel)");
  const pages = (fs.readdirSync(panel, { recursive: true }) as string[]).filter((f) => path.basename(f) === "page.tsx");
  tests["there are admin pages to check"] = () => assert.ok(pages.length >= 19, `found ${pages.length}`);
  for (const page of pages) {
    tests[`admin page ${page}: calls the right guard before any database read`] = () => {
      const source = fs.readFileSync(path.join(panel, page), "utf8");
      const body = source.slice(source.indexOf("export default async function"));
      const guard = body.search(/await require(Admin|Staff)\(\)/);
      assert.ok(guard > 0, "no requireAdmin() / requireStaff()");
      const read = body.search(/prisma\.|await get|await load/);
      assert.ok(read === -1 || guard < read, "the guard must come before any data is read");
      if (/await requireStaff\(\)/.test(body)) assert.match(page, /^(orders|users|pricing|files)[\\/]/, "only the operations areas may use requireStaff()");
    };
  }
  return runSuite("actions/admin-guard", tests);
}
