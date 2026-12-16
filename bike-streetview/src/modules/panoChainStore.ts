import {
  deleteLocalItem,
  fetchLocalRecord,
  putLocalItem,
} from "./localDataApi";
import { isPanoChain, type PanoChain } from "./panoChain";

/**
 * パノラマ列の保存先。開発サーバーの .data/pano-chains.json に
 * { [routeId]: PanoChain } の形で永続化する（更新はルート単位）。
 */
const API_PATH = "/api/pano-chains";
const LABEL = "パノラマ列";

export async function loadPanoChains(): Promise<Record<string, PanoChain>> {
  return fetchLocalRecord(API_PATH, LABEL, isPanoChain);
}

export async function loadPanoChain(
  routeId: string
): Promise<PanoChain | null> {
  return (await loadPanoChains())[routeId] ?? null;
}

export async function savePanoChain(chain: PanoChain): Promise<void> {
  await putLocalItem(API_PATH, chain.routeId, chain, LABEL);
}

export async function deletePanoChain(routeId: string): Promise<void> {
  await deleteLocalItem(API_PATH, routeId, LABEL);
}
