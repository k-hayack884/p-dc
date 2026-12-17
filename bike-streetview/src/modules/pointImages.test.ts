import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exportPointImages,
  importPointImages,
  parsePointImage,
  storeDrafts,
} from "./pointImages";

describe("pointImages", () => {
  let stored: Map<string, Blob>;
  let failPut: boolean;

  beforeEach(() => {
    stored = new Map();
    failPut = false;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        if (failPut) {
          return new Response('{"error":"容量不足"}', { status: 500 });
        }
        stored.set(path, init?.body as Blob);
        return new Response("{}");
      }
      if (method === "DELETE") {
        stored.delete(path);
        return new Response("{}");
      }
      const blob = stored.get(path);
      return {
        ok: Boolean(blob),
        status: blob ? 200 : 404,
        blob: async () => blob,
        json: async () => ({}),
      };
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const newDraft = (text: string) => ({
    credit: ` ${text} `,
    blob: new Blob([text], { type: "image/jpeg" }),
    previewUrl: "blob:x",
  });

  it("新しい画像だけを保存し、位置と出典を保つ", async () => {
    const { images, newIds } = await storeDrafts([
      null,
      { id: "old", credit: "既存" },
      newDraft("new"),
    ]);
    expect(newIds).toHaveLength(1);
    expect(images).toEqual([
      null,
      { id: "old", credit: "既存" },
      { id: newIds[0], credit: "new" },
    ]);
    expect([...stored.keys()]).toEqual([`/api/point-images/${newIds[0]}`]);
  });

  it("途中で保存に失敗したら、保存済みの分も取り消す", async () => {
    const failing = newDraft("b");
    Object.defineProperty(failing, "blob", {
      get: () => {
        failPut = true;
        return new Blob();
      },
    });
    await expect(storeDrafts([newDraft("a"), failing])).rejects.toThrow(
      "容量不足"
    );
    expect(stored.size).toBe(0);
  });

  it("書き出した画像を、別のPCで同じ内容に戻せる", async () => {
    stored.set(
      "/api/point-images/a",
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0, 200])], {
        type: "image/jpeg",
      })
    );
    const { images, missingCount } = await exportPointImages(["a", "none"]);
    expect(missingCount).toBe(1);

    stored.clear();
    await importPointImages(images);
    const restored = stored.get("/api/point-images/a") as Blob;
    expect([...new Uint8Array(await restored.arrayBuffer())]).toEqual([
      0xff, 0xd8, 0xff, 0, 200,
    ]);
  });

  it("壊れた記録は画像なしとして扱う", () => {
    expect(parsePointImage({ id: "../x", credit: "" })).toBeNull();
    expect(parsePointImage("a")).toBeNull();
    expect(parsePointImage({ id: "a" })).toEqual({ id: "a", credit: "" });
  });
});
