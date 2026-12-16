import {
  deleteLocalItem,
  fetchLocalRecord,
  putLocalItem,
} from "./localDataApi";
import type { PanoChainSettings } from "./panoChainSegments";

/**
 * ルートごとの「パノラマ列を使う区間」の設定の保存先。
 * 開発サーバーの .data/pano-chain-settings.json に { [routeId]: PanoChainSettings } で保存する。
 */
const API_PATH = "/api/pano-chain-settings";
const LABEL = "区間の設定";

function isSettings(value: unknown): value is PanoChainSettings {
  if (!value || typeof value !== "object") return false;
  const settings = value as Partial<PanoChainSettings>;
  return Array.isArray(settings.segments) && Array.isArray(settings.extraRanges);
}

export async function loadPanoChainSettings(): Promise<
  Record<string, PanoChainSettings>
> {
  return fetchLocalRecord(API_PATH, LABEL, isSettings);
}

export async function savePanoChainSettings(
  routeId: string,
  settings: PanoChainSettings
): Promise<void> {
  await putLocalItem(API_PATH, routeId, settings, LABEL);
}

export async function deletePanoChainSettings(routeId: string): Promise<void> {
  await deleteLocalItem(API_PATH, routeId, LABEL);
}
