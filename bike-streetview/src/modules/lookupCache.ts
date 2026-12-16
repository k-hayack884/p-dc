/**
 * Street Viewの問い合わせ結果のキャッシュ。
 * 「画像がない」は覚え続け、通信失敗などは短時間だけ覚えて、あとで問い合わせ直す。
 */

/** 一時的な失敗を覚えておく時間 [ms]（毎フレーム問い合わせないため） */
export const TEMPORARY_FAILURE_MS = 5000;

/**
 * 画像が存在しないという応答か。
 * UNKNOWN_ERROR・OVER_QUERY_LIMIT・通信断などは、やり直せば取れることがある
 */
export function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return /ZERO_RESULTS|NOT_FOUND/.test(`${String(code)} ${String(message)}`);
}

export class LookupCache<T> {
  private values = new Map<string, { value: T; expiresAt: number }>();

  get(key: string): T | undefined {
    const cached = this.values.get(key);
    if (!cached) return undefined;
    if (cached.expiresAt <= Date.now()) {
      this.values.delete(key);
      return undefined;
    }
    return cached.value;
  }

  set(key: string, value: T): void {
    this.values.set(key, { value, expiresAt: Number.POSITIVE_INFINITY });
  }

  /** 失敗したときの値を覚える。存在しないと分かったときだけ覚え続ける */
  setFailure(key: string, value: T, error: unknown): void {
    if (isNotFoundError(error)) this.set(key, value);
    else this.setTemporary(key, value);
  }

  setTemporary(key: string, value: T): void {
    this.values.set(key, { value, expiresAt: Date.now() + TEMPORARY_FAILURE_MS });
  }

  /** 一時的な失敗として覚えているか */
  isTemporary(key: string): boolean {
    const cached = this.values.get(key);
    return cached !== undefined && Number.isFinite(cached.expiresAt);
  }
}

/** 一時的な失敗なら、少し待って1回だけやり直す（時間に余裕のある事前作成用） */
export async function retryOnce<T>(
  request: () => Promise<T>,
  waitMs = 500
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (isNotFoundError(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return request();
  }
}
