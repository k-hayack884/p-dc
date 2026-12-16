import type { CustomRoute } from "./customRoutes";
import type { PanoChainSettings } from "./panoChainSegments";

const STORAGE_PREFIX = "bike-streetview:";
const BACKUP_STORAGE_PREFIX = "bike-streetview-backup:";
const EXPORT_SCHEMA = "bike-streetview-local-data";
const EXPORT_VERSION = 1;

/**
 * 移行するルート。利用者が入力した内容だけを持ち、経路の点や標高は含めない
 * （移行先でRoutes APIから取得し直す）。
 */
export type TransferRoute = Pick<
  CustomRoute,
  "id" | "createdAt" | "request" | "panoSegments"
> & { panoChainSettings?: PanoChainSettings };

export type AppDataExport = {
  schema: typeof EXPORT_SCHEMA;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  items: Record<string, string>;
  /** 以前の書き出しデータには無い */
  routes?: TransferRoute[];
};

export type ImportAppDataResult = {
  importedCount: number;
  skippedCount: number;
  backupKey: string | null;
};

export function toTransferRoutes(
  customRoutes: CustomRoute[],
  settings: Record<string, PanoChainSettings>
): TransferRoute[] {
  return customRoutes.map(({ id, createdAt, request, panoSegments }) => ({
    id,
    createdAt,
    request,
    ...(panoSegments ? { panoSegments } : {}),
    ...(settings[id] ? { panoChainSettings: settings[id] } : {}),
  }));
}

function isTransferRoute(value: unknown): value is TransferRoute {
  if (!value || typeof value !== "object") return false;
  const route = value as Partial<TransferRoute>;
  return (
    typeof route.id === "string" &&
    typeof route.createdAt === "string" &&
    typeof route.request?.name === "string" &&
    Boolean(route.request.origin) &&
    Boolean(route.request.destination) &&
    Array.isArray(route.request.intermediates)
  );
}

export function exportAppData(
  storage: Storage,
  routes: TransferRoute[] = []
): AppDataExport {
  const items: Record<string, string> = {};

  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(STORAGE_PREFIX)) continue;

    const value = storage.getItem(key);
    if (value === null) continue;

    items[key] = value;
  }

  return {
    schema: EXPORT_SCHEMA,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    items,
    ...(routes.length > 0 ? { routes } : {}),
  };
}

export function serializeAppDataExport(data: AppDataExport): string {
  return JSON.stringify(data, null, 2);
}

export function appDataExportFilename(date = new Date()): string {
  const timestamp = date
    .toISOString()
    .replaceAll(":", "")
    .replace(/\.\d{3}Z$/, "Z");
  return `bike-streetview-data-${timestamp}.json`;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.entries(value).every(
    ([key, item]) => typeof key === "string" && typeof item === "string"
  );
}

export function parseAppDataExport(jsonText: string): AppDataExport {
  const parsed = JSON.parse(jsonText) as Partial<AppDataExport>;

  if (
    parsed.schema !== EXPORT_SCHEMA ||
    parsed.version !== EXPORT_VERSION ||
    typeof parsed.exportedAt !== "string" ||
    !isStringRecord(parsed.items)
  ) {
    throw new Error("Bike Street Viewの移行データではありません");
  }

  return {
    schema: parsed.schema,
    version: parsed.version,
    exportedAt: parsed.exportedAt,
    items: parsed.items,
    ...(Array.isArray(parsed.routes)
      ? { routes: parsed.routes.filter(isTransferRoute) }
      : {}),
  };
}

export function importAppData(
  storage: Storage,
  data: AppDataExport
): ImportAppDataResult {
  let importedCount = 0;
  let skippedCount = 0;
  const backupData = exportAppData(storage);
  const backupKey =
    Object.keys(backupData.items).length > 0
      ? `${BACKUP_STORAGE_PREFIX}${backupData.exportedAt}`
      : null;

  if (backupKey) {
    storage.setItem(backupKey, serializeAppDataExport(backupData));
  }

  Object.entries(data.items).forEach(([key, value]) => {
    if (!key.startsWith(STORAGE_PREFIX)) {
      skippedCount++;
      return;
    }

    storage.setItem(key, value);
    importedCount++;
  });

  return { importedCount, skippedCount, backupKey };
}
