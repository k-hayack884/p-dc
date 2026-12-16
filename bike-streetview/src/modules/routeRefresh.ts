import type { Route } from "../types";
import type { CustomRoute } from "./customRoutes";
import { createGoogleRoutesRoute } from "./googleRoutesLoader";
import { isGoalDistance } from "./rideProgressRecorder";
import { totalDistance } from "./routeLoader";
import { getPointAtDistance } from "./routeSampler";
import { projectOntoRoute } from "./streetViewController";

/** Routes APIの緯度経度を保存できる日数（サービス固有規約 20.3） */
const ROUTE_MAX_AGE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 進捗を合わせるとき、同じ割合の地点の前後で探す範囲 [m] */
const PROGRESS_WINDOW_MIN_METERS = 500;
const PROGRESS_WINDOW_RATIO = 0.05;

/**
 * 経路を取得し直したほうがよいか。
 * 取得日が無いものは、曲がり角が削れた古い形式で保存されている。
 */
export function needsRouteRefresh(
  customRoute: CustomRoute,
  now = Date.now()
): boolean {
  if (!customRoute.fetchedAt) return true;
  const fetchedAt = Date.parse(customRoute.fetchedAt);
  return !(now - fetchedAt < ROUTE_MAX_AGE_DAYS * DAY_MS);
}

/** 保存してある地点と移動手段から、同じIDのまま経路だけを取得し直す（保存はしない） */
export async function refetchCustomRoute(
  customRoute: CustomRoute
): Promise<{ customRoute: CustomRoute; warning?: string }> {
  const result = await createGoogleRoutesRoute(customRoute.request);
  return {
    customRoute: {
      ...customRoute,
      route: result.route,
      routeType: result.routeType,
      fetchedAt: new Date().toISOString(),
    },
    warning: result.warning,
  };
}

/**
 * 古い経路での進捗を、新しい経路上の最寄り地点の距離に置き換える。
 * 同じ道を2回通るルートで別の周回に飛ばないよう、同じ割合の地点の近くだけを探す。
 */
export function remapProgress(
  oldRoute: Route,
  newRoute: Route,
  distanceM: number
): number {
  if (distanceM <= 0) return 0;
  const oldTotal = totalDistance(oldRoute);
  const newTotal = totalDistance(newRoute);
  if (isGoalDistance(distanceM, oldTotal)) return newTotal;

  const expected = (distanceM / oldTotal) * newTotal;
  const projection = projectOntoRoute(
    newRoute,
    getPointAtDistance(oldRoute, distanceM),
    expected,
    Math.max(PROGRESS_WINDOW_MIN_METERS, newTotal * PROGRESS_WINDOW_RATIO)
  );
  return projection.distanceM;
}
