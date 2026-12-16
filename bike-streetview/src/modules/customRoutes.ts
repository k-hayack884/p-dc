import type { Route } from "../types";
import type {
  CreateGoogleRouteRequest,
  GoogleRoutesResult,
} from "./googleRoutesLoader";
import {
  deleteLocalItem,
  fetchLocalData,
  putLocalItem,
} from "./localDataApi";

const API_PATH = "/api/custom-routes";
const LABEL = "保存済みルート";
/** ファイル永続化に移行する前、ポートごとに分離されていた保存先 */
const LEGACY_STORAGE_KEY = "bike-streetview:custom-routes";

export type CustomRoute = {
  id: string;
  createdAt: string;
  /** 経路をRoutes APIから取得した日時。曲がり角を残す形式より前のデータには無い */
  fetchedAt?: string;
  request: CreateGoogleRouteRequest;
  route: Route;
  routeType: GoogleRoutesResult["routeType"];
  /**
   * 地点の間ごと（出発地→経由地1, 経由地1→経由地2, …, →目的地）に
   * パノラマ列を使うか。省略時はすべての区間で使う
   */
  panoSegments?: boolean[];
};

function isCustomRoute(value: unknown): value is CustomRoute {
  if (!value || typeof value !== "object") return false;
  const route = value as Partial<CustomRoute>;
  return (
    typeof route.id === "string" &&
    typeof route.createdAt === "string" &&
    typeof route.routeType === "string" &&
    Boolean(route.request) &&
    Boolean(route.route) &&
    Array.isArray(route.route?.points)
  );
}

async function fetchCustomRoutes(): Promise<CustomRoute[]> {
  const routes = await fetchLocalData(API_PATH, LABEL);
  if (!Array.isArray(routes)) {
    throw new Error(`${LABEL}の読み込みに失敗しました: 応答の形式が不正です`);
  }
  return routes.filter(isCustomRoute);
}

function loadLegacyLocalStorageRoutes(): CustomRoute[] {
  const storedValue = window.localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!storedValue) return [];

  try {
    const routes = JSON.parse(storedValue) as unknown;
    return Array.isArray(routes) ? routes.filter(isCustomRoute) : [];
  } catch {
    return [];
  }
}

/**
 * 開発サーバー（.data/custom-routes.json）に永続化されたルート作成データを
 * 取得する。localStorageと違いオリジン（ポート）に依存しないため、
 * 起動ポートが変わっても同じデータを参照できる。
 *
 * そのオリジンのlocalStorageに旧方式で保存されたルート（旧形式の移行データを
 * 読み込んだ場合を含む）が残っていれば、サーバー側に無いものだけを移す。
 * 旧データは、移した内容をサーバーから読み戻せたときだけ削除する。
 */
export async function loadCustomRoutes(): Promise<CustomRoute[]> {
  const serverRoutes = await fetchCustomRoutes();
  const legacyRoutes = loadLegacyLocalStorageRoutes();
  if (legacyRoutes.length === 0) return serverRoutes;

  const serverIds = new Set(serverRoutes.map((route) => route.id));
  // 追加したものが先頭に来るため、後ろから送って元の並びを保つ
  for (const route of legacyRoutes.toReversed()) {
    if (serverIds.has(route.id)) continue;
    await putLocalItem(API_PATH, route.id, route, LABEL);
  }

  const migratedRoutes = await fetchCustomRoutes();
  const migratedIds = new Set(migratedRoutes.map((route) => route.id));
  if (!legacyRoutes.every((route) => migratedIds.has(route.id))) {
    throw new Error("旧形式のルートを移行できませんでした。旧データは残しています");
  }
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  return migratedRoutes;
}

export async function saveCustomRoute(
  request: CreateGoogleRouteRequest,
  result: GoogleRoutesResult,
  panoSegments?: boolean[]
): Promise<CustomRoute> {
  const customRoute: CustomRoute = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    fetchedAt: new Date().toISOString(),
    request,
    route: result.route,
    routeType: result.routeType,
    ...(panoSegments ? { panoSegments } : {}),
  };
  await putCustomRoute(customRoute);
  return customRoute;
}

/** 同じIDのルートを置き換える（無ければ追加する） */
export async function putCustomRoute(customRoute: CustomRoute): Promise<void> {
  await putLocalItem(API_PATH, customRoute.id, customRoute, LABEL);
}

export async function deleteCustomRoute(routeId: string): Promise<void> {
  await deleteLocalItem(API_PATH, routeId, LABEL);
}
