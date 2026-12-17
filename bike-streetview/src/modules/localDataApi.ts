/**
 * 開発サーバーの .data/ に保存するAPIの共通処理。
 * 失敗を「データなし」と取り違えないよう、失敗時は必ず例外にする。
 */
export async function requestLocalData(
  path: string,
  action: string,
  init?: RequestInit
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error(`${action}に失敗しました: サーバーに接続できません`);
  }
  if (response.ok) return response;

  const detail = await response
    .json()
    .then((body: { error?: unknown }) => body.error)
    .catch(() => null);
  throw new Error(
    `${action}に失敗しました: ${
      typeof detail === "string" ? detail : `HTTP ${response.status}`
    }`
  );
}

export async function fetchLocalData(
  path: string,
  label: string
): Promise<unknown> {
  const action = `${label}の読み込み`;
  const response = await requestLocalData(path, action);
  try {
    return await response.json();
  } catch {
    throw new Error(`${action}に失敗しました: 応答の形式が不正です`);
  }
}

export async function putLocalItem(
  path: string,
  id: string,
  item: unknown,
  label: string
): Promise<void> {
  await requestLocalData(`${path}/${encodeURIComponent(id)}`, `${label}の保存`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
  });
}

export async function deleteLocalItem(
  path: string,
  id: string,
  label: string
): Promise<void> {
  await requestLocalData(`${path}/${encodeURIComponent(id)}`, `${label}の削除`, {
    method: "DELETE",
  });
}

/** { [routeId]: 値 } 形式の応答を、正しい要素だけにして返す */
export async function fetchLocalRecord<T>(
  path: string,
  label: string,
  isItem: (value: unknown) => value is T
): Promise<Record<string, T>> {
  const body = await fetchLocalData(path, label);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error(`${label}の読み込みに失敗しました: 応答の形式が不正です`);
  }
  return Object.fromEntries(
    Object.entries(body).filter(([, item]) => isItem(item))
  ) as Record<string, T>;
}
