import type { IncomingMessage, ServerResponse } from "node:http";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname } from "node:path";

export function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown
): void {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

export async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** 1つのJSONファイルの中身を、ID単位で読み書きする方法 */
export type Collection<T> = {
  empty: () => T;
  isValid: (value: unknown) => value is T;
  upsert: (data: T, id: string, item: unknown) => T;
  remove: (data: T, id: string) => T;
};

type Identified = { id?: unknown };

function hasId(item: unknown, id: string): boolean {
  return (item as Identified | null)?.id === id;
}

/** idを持つ要素の配列（新しいものが先頭） */
export const listCollection: Collection<unknown[]> = {
  empty: () => [],
  isValid: (value): value is unknown[] => Array.isArray(value),
  upsert: (data, id, item) =>
    data.some((entry) => hasId(entry, id))
      ? data.map((entry) => (hasId(entry, id) ? item : entry))
      : [item, ...data],
  remove: (data, id) => data.filter((entry) => !hasId(entry, id)),
};

/** { [id]: 値 } 形式のオブジェクト */
export const recordCollection: Collection<Record<string, unknown>> = {
  empty: () => ({}),
  isValid: (value): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value),
  upsert: (data, id, item) => ({ ...data, [id]: item }),
  remove: (data, id) =>
    Object.fromEntries(Object.entries(data).filter(([key]) => key !== id)),
};

/**
 * ファイルが無ければ空として扱う。壊れている場合は空とみなさず例外にする
 * （空とみなすと、次の保存で残っていたデータを上書きしてしまうため）。
 */
export function readCollection<T>(file: string, collection: Collection<T>): T {
  if (!existsSync(file)) return collection.empty();

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw brokenFileError(file, error);
  }
  if (!collection.isValid(parsed)) throw brokenFileError(file);
  return parsed;
}

function brokenFileError(file: string, cause?: unknown): Error {
  const name = basename(file);
  const backup = existsSync(`${file}.bak`)
    ? `（1つ前の内容は .data/${name}.bak にあります）`
    : "";
  return new Error(
    `保存データ .data/${name} を読み取れません。上書きを防ぐため保存を止めています${backup}`,
    { cause }
  );
}

/** 1つ前の内容を.bakに残し、一時ファイル経由で置き換える */
export function writeCollection<T>(file: string, data: T): void {
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) copyFileSync(file, `${file}.bak`);
  const temporaryFile = `${file}.${process.pid}.tmp`;
  writeFileSync(temporaryFile, JSON.stringify(data));
  renameSync(temporaryFile, file);
}

export const ID_PATTERN = /^[A-Za-z0-9][\w-]*$/;

/**
 * JSONファイルをID単位で更新するAPI。
 * GET / : 全件、PUT /:id : 1件の追加・更新、DELETE /:id : 1件の削除。
 * 全件の置き換えは受け付けない（古い一覧による上書きを防ぐため）。
 */
export function createCollectionHandler<T>(
  file: string,
  collection: Collection<T>
) {
  return async (
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> => {
    try {
      const id = (request.url ?? "/").split("?")[0].replace(/^\//, "");

      if (request.method === "GET" && id === "") {
        sendJson(response, 200, readCollection(file, collection));
        return;
      }
      if ((request.method !== "PUT" && request.method !== "DELETE") || !id) {
        sendJson(response, 405, { error: "この操作には対応していません" });
        return;
      }
      if (!ID_PATTERN.test(id)) {
        sendJson(response, 400, { error: "ルートIDが不正です" });
        return;
      }

      if (request.method === "DELETE") {
        const current = readCollection(file, collection);
        writeCollection(file, collection.remove(current, id));
        sendJson(response, 200, { ok: true });
        return;
      }

      let item: unknown;
      try {
        item = await readJsonBody(request);
      } catch {
        sendJson(response, 400, { error: "リクエストJSONが不正です" });
        return;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        sendJson(response, 400, { error: "保存する内容が不正です" });
        return;
      }
      if ("id" in item && item.id !== id) {
        sendJson(response, 400, { error: "ルートIDが一致しません" });
        return;
      }
      // 本文を受け取った後に読み直し、同時に届いた別ルートの更新を消さない
      const current = readCollection(file, collection);
      writeCollection(file, collection.upsert(current, id, item));
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 500, { error: (error as Error).message });
    }
  };
}
