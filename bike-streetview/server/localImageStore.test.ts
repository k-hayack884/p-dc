// @vitest-environment node
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImageHandler } from "./localImageStore";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("createImageHandler", () => {
  let root: string;
  let directory: string;
  let server: Server;
  let baseUrl: string;
  const put = (path: string, body: string | Uint8Array<ArrayBuffer>) =>
    fetch(`${baseUrl}${path}`, { method: "PUT", body });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "bike-sv-image-"));
    directory = join(root, "point-images");
    server = createServer(createImageHandler(directory));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  it("保存した画像をそのまま返し、削除できる", async () => {
    expect((await put("/abc-1", JPEG)).status).toBe(200);
    const response = await fetch(`${baseUrl}/abc-1`);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
    expect(readdirSync(directory)).toEqual(["abc-1.jpg"]);

    await fetch(`${baseUrl}/abc-1`, { method: "DELETE" });
    expect((await fetch(`${baseUrl}/abc-1`)).status).toBe(404);
  });

  it("JPEG以外・大きすぎる画像・不正なIDは保存しない", async () => {
    expect((await put("/a", "<svg></svg>")).status).toBe(400);
    const large = new Uint8Array(10 * 1024 * 1024 + 1);
    large.set(JPEG);
    expect((await put("/a", large)).status).toBe(413);
    expect((await put("/..%2Fa", JPEG)).status).toBe(400);
    expect(existsSync(directory)).toBe(false);
  });
});
