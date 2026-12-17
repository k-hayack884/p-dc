import { deleteLocalItem, requestLocalData } from "./localDataApi";

/**
 * 経由地・目的地の解説に付ける画像。
 * 開発サーバーの .data/point-images/ に保存する（Gitには入らない）。
 */
const API_PATH = "/api/point-images";
const LABEL = "画像";
/** 拡大表示で細部が見える大きさ [px] */
const MAX_SIDE_PX = 1600;
const JPEG_QUALITY = 0.85;
const ID_PATTERN = /^[A-Za-z0-9][\w-]*$/;

export const IMAGE_CREDIT_MAX_LENGTH = 200;

export type PointImage = {
  id: string;
  /** 出典（作品名・作者・所蔵先など） */
  credit: string;
};

/** 編集中の画像。blobがあるのは、まだ保存していない新しい画像 */
export type PointImageDraft =
  | { credit: string; id: string }
  | { credit: string; blob: Blob; previewUrl: string };

export function parsePointImage(value: unknown): PointImage | null {
  if (!value || typeof value !== "object") return null;
  const { id, credit } = value as Partial<PointImage>;
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  return {
    id,
    credit:
      typeof credit === "string"
        ? credit.trim().slice(0, IMAGE_CREDIT_MAX_LENGTH)
        : "",
  };
}

export function pointImageUrl(id: string): string {
  return `${API_PATH}/${encodeURIComponent(id)}`;
}

/** 長辺を縮めてJPEGにする。撮影場所などの付加情報も取り除かれる */
export async function shrinkImage(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(
      "この画像は読み込めません。JPEG・PNG・WebPの画像を選んでください。"
    );
  }
  try {
    const scale = Math.min(
      1,
      MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height)
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像を変換できませんでした");
    // JPEGは透明を扱えず黒くなるため、白を敷く
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    );
    if (!blob) throw new Error("画像を変換できませんでした");
    return blob;
  } finally {
    bitmap.close();
  }
}

export async function savePointImage(id: string, blob: Blob): Promise<void> {
  await requestLocalData(pointImageUrl(id), `${LABEL}の保存`, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
}

/** 消せなくても走行や編集には影響しないので、失敗しても続ける */
export async function deletePointImages(ids: string[]): Promise<void> {
  await Promise.all(
    ids.map((id) =>
      deleteLocalItem(API_PATH, id, LABEL).catch((error) =>
        console.warn("使わなくなった画像を削除できませんでした", error)
      )
    )
  );
}

/** 編集中の画像を保存し、記録に残す形にする。1枚でも失敗したら取り消す */
export async function storeDrafts(
  drafts: Array<PointImageDraft | null>
): Promise<{ images: Array<PointImage | null>; newIds: string[] }> {
  const newIds: string[] = [];
  const images: Array<PointImage | null> = [];
  try {
    for (const draft of drafts) {
      if (!draft) {
        images.push(null);
        continue;
      }
      const credit = draft.credit.trim().slice(0, IMAGE_CREDIT_MAX_LENGTH);
      if ("id" in draft) {
        images.push({ id: draft.id, credit });
        continue;
      }
      const id = crypto.randomUUID();
      await savePointImage(id, draft.blob);
      newIds.push(id);
      images.push({ id, credit });
    }
  } catch (error) {
    await deletePointImages(newIds);
    throw error;
  }
  return { images, newIds };
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 移行データ用に、画像を文字列にして取り出す。見つからない画像は数だけ返す */
export async function exportPointImages(
  ids: string[]
): Promise<{ images: Record<string, string>; missingCount: number }> {
  const images: Record<string, string> = {};
  let missingCount = 0;
  for (const id of ids) {
    try {
      const response = await requestLocalData(
        pointImageUrl(id),
        `${LABEL}の読み込み`
      );
      images[id] = await toDataUrl(await response.blob());
    } catch {
      missingCount += 1;
    }
  }
  return { images, missingCount };
}

export async function importPointImages(
  images: Record<string, string>
): Promise<void> {
  for (const [id, dataUrl] of Object.entries(images)) {
    const bytes = Uint8Array.from(
      atob(dataUrl.slice(dataUrl.indexOf(",") + 1)),
      (character) => character.charCodeAt(0)
    );
    await savePointImage(id, new Blob([bytes], { type: "image/jpeg" }));
  }
}
