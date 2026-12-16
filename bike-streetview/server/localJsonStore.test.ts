// @vitest-environment node
import { createServer, type Server } from "node:http";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createCollectionHandler,
  listCollection,
  recordCollection,
  type Collection,
} from "./localJsonStore";

describe("localJsonStore", () => {
  let directory: string;
  let file: string;
  let server: Server;
  let baseUrl: string;

  async function start<T>(collection: Collection<T>) {
    server = createServer(createCollectionHandler(file, collection));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const put = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, { method: "PUT", body: JSON.stringify(body) });
  const read = () => JSON.parse(readFileSync(file, "utf8"));

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "bike-sv-"));
    file = join(directory, "data.json");
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });

  it("1件ずつ追加・更新・削除し、他の要素を残す", async () => {
    await start(listCollection);
    await put("/a", { id: "a", name: "1" });
    await put("/b", { id: "b" });
    await put("/a", { id: "a", name: "2" });
    expect(read()).toEqual([{ id: "b" }, { id: "a", name: "2" }]);

    await fetch(`${baseUrl}/b`, { method: "DELETE" });
    expect(read()).toEqual([{ id: "a", name: "2" }]);
    expect(readdirSync(directory).sort()).toEqual([
      "data.json",
      "data.json.bak",
    ]);
  });

  it("同時に届いた更新をどちらも残す", async () => {
    await start(recordCollection);
    const ids = Array.from({ length: 10 }, (_, index) => `route-${index}`);
    await Promise.all(ids.map((id) => put(`/${id}`, { value: id })));
    expect(Object.keys(read()).sort()).toEqual(ids);
  });

  it("壊れたファイルは空とみなさず、上書きもしない", async () => {
    await start(listCollection);
    writeFileSync(file, "[{broken");

    expect((await fetch(baseUrl)).status).toBe(500);
    expect((await put("/a", { id: "a" })).status).toBe(500);
    expect((await fetch(`${baseUrl}/a`, { method: "DELETE" })).status).toBe(500);
    expect(readFileSync(file, "utf8")).toBe("[{broken");
  });

  it("全件の置き換えと不正なIDを拒否する", async () => {
    await start(listCollection);
    expect((await put("/", [])).status).toBe(405);
    expect((await put("/__proto__", {})).status).toBe(400);
    expect((await put("/a", { id: "b" })).status).toBe(400);
    expect(existsSync(file)).toBe(false);
  });
});
