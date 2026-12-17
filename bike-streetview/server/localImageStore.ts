import type { IncomingMessage, ServerResponse } from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ID_PATTERN, sendJson } from "./localJsonStore";

/** 画面側で縮小してから送るので、通常は1MBに届かない */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** 大きすぎる場合はnull */
async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    // 途中で読むのをやめると理由を返せないので、読み捨てる
    if (size <= MAX_IMAGE_BYTES) chunks.push(buffer);
  }
  return size <= MAX_IMAGE_BYTES ? Buffer.concat(chunks) : null;
}

function isJpeg(data: Buffer): boolean {
  return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

/**
 * JPEG画像を1件1ファイルで保存するAPI。
 * GET・PUT・DELETE /:id 。画像を差し替えるときは、画面側が新しいidを付ける。
 */
export function createImageHandler(directory: string) {
  return async (
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> => {
    try {
      const id = (request.url ?? "/").split("?")[0].replace(/^\//, "");
      if (!ID_PATTERN.test(id)) {
        sendJson(response, 400, { error: "画像IDが不正です" });
        return;
      }
      const file = join(directory, `${id}.jpg`);

      if (request.method === "GET") {
        if (!existsSync(file)) {
          sendJson(response, 404, { error: "画像がありません" });
          return;
        }
        response.setHeader("Content-Type", "image/jpeg");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Cache-Control", "private, max-age=31536000");
        response.end(readFileSync(file));
        return;
      }
      if (request.method === "DELETE") {
        rmSync(file, { force: true });
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method !== "PUT") {
        sendJson(response, 405, { error: "この操作には対応していません" });
        return;
      }

      const data = await readBody(request);
      if (!data) {
        sendJson(response, 413, { error: "画像が大きすぎます（10MBまで）" });
        return;
      }
      if (!isJpeg(data)) {
        sendJson(response, 400, { error: "JPEG画像ではありません" });
        return;
      }
      mkdirSync(directory, { recursive: true });
      const temporaryFile = `${file}.${process.pid}.tmp`;
      writeFileSync(temporaryFile, data);
      renameSync(temporaryFile, file);
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 500, { error: (error as Error).message });
    }
  };
}
