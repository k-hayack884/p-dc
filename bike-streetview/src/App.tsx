import {
  type ChangeEvent,
  type FormEvent,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./App.css";
import type { Route, RoutePoint, SensorAdapter } from "./types";
import { totalDistance } from "./modules/routeLoader";
import { getPointAtDistance } from "./modules/routeSampler";
import { gradeFactor } from "./modules/grade";
import { KeyboardSensor } from "./modules/sensorKeyboard";
import { ScreenWakeLock } from "./modules/screenWakeLock";
import {
  isPortSelectionCancelled,
  SerialSensor,
} from "./modules/sensorSerial";
import type { SerialSensorStatus } from "./modules/sensorSerial";
import { VirtualEsp32Sensor } from "./modules/sensorVirtualEsp32";
import {
  loadMapsApi,
  StreetViewController,
  type StreetViewDiagnosticEntry,
  type StreetViewMask,
  type StreetViewMotionMode,
} from "./modules/streetViewController";
import { ADDRESS_UPDATE_INTERVAL_METERS } from "./modules/streetViewPolicy";
import {
  loadStreetViewMonthlyUsage,
  recordStreetViewUsage,
  STREET_VIEW_MONTHLY_FREE_CAP,
  type StreetViewMonthlyUsage,
} from "./modules/streetViewUsage";
import { loadRouteFromKmzUrl } from "./modules/kmzRouteLoader";
import {
  loadGoogleRoutesRoute,
  type GoogleRouteId,
  type RouteWaypointInput,
} from "./modules/googleRoutesLoader";
import {
  deleteCustomRoute,
  loadCustomRoutes,
  putCustomRoute,
  type CustomRoute,
} from "./modules/customRoutes";
import { RouteCreator } from "./RouteCreator";
import {
  MotionTrialResultDialog,
  MotionTrialStartDialog,
} from "./MotionTrialDialog";
import {
  formatDuration,
  isMotionMode,
  loadMotionTrials,
  MOTION_MODES,
  motionModeLabel,
  MotionTrialRecorder,
  saveMotionTrials,
  TRIAL_TARGET_SECONDS,
  type MotionTrial,
  type MotionTrialAnswers,
  type MotionTrialMeasurement,
} from "./modules/motionTrial";
import { PanoChainEditor } from "./PanoChainEditor";
import {
  isChainStale,
  summarizeChain,
  type PanoChain,
} from "./modules/panoChain";
import {
  deletePanoChain,
  loadPanoChain,
  loadPanoChains,
} from "./modules/panoChainStore";
import {
  locatePointsOnRoute,
  type PanoChainSettings,
} from "./modules/panoChainSegments";
import {
  deletePanoChainSettings,
  loadPanoChainSettings,
  savePanoChainSettings,
} from "./modules/panoChainSettingsStore";
import type { PanoChainSectionPoint } from "./PanoChainEditor";
import {
  clearRouteProgress,
  loadRouteProgress,
  saveRouteProgress,
} from "./modules/routeProgress";
import {
  needsRouteRefresh,
  refetchCustomRoute,
  remapProgress,
} from "./modules/routeRefresh";
import { countRouteCompletions } from "./modules/routeCompletions";
import { loadRides, RideRecorder } from "./modules/rideHistory";
import type { Ride, RideInput } from "./modules/rideHistory";
import { ArrivalGuide } from "./ArrivalGuide";
import type { ArrivalGuideContent } from "./ArrivalGuide";
import {
  deletePointImages,
  exportPointImages,
  importPointImages,
  parsePointImage,
  storeDrafts,
  type PointImage,
  type PointImageDraft,
} from "./modules/pointImages";
import { PointImageField } from "./PointImageField";
import { RideSummary } from "./RideSummary";
import type { ResumableRide } from "./RideSummary";
import {
  isGoalDistance,
  RideProgressRecorder,
} from "./modules/rideProgressRecorder";
import {
  appDataExportFilename,
  exportAppData,
  importAppData,
  parseAppDataExport,
  serializeAppDataExport,
  toTransferRoutes,
  type TransferRoute,
} from "./modules/appDataTransfer";
import { reverseGeocodeArea } from "./modules/locationAddress";
import routeKmzUrl from "../routes/sources/osaka-kyoto-yodogawa.kmz?url";

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const DELETED_BUILT_IN_ROUTES_KEY = "bike-streetview:deleted-built-in-routes";
const ROUTE_TITLES_KEY = "bike-streetview:route-titles";
const ROUTE_DESCRIPTIONS_KEY = "bike-streetview:route-descriptions";
const ROUTE_POINT_LABELS_KEY = "bike-streetview:route-point-labels";
const MOTION_MODE_KEY = "bike-streetview:motion-mode";

function loadMotionMode(): StreetViewMotionMode {
  // 既定は「まとめ」（直線は約50mごと・曲がり角付近のみ1枚ずつ）
  const saved = window.localStorage.getItem(MOTION_MODE_KEY);
  return isMotionMode(saved) ? saved : "hop";
}

/** 酔いの比較で計測中の走行 */
type ActiveTrial = Pick<
  MotionTrial,
  "startedAt" | "mode" | "routeId" | "routeName" | "startDistanceM" | "usesChain"
>;
const MINI_MAP_WIDTH = 330;
const MINI_MAP_HEIGHT = 210;
const MINI_MAP_PADDING = 21;
const WAYPOINT_ARRIVAL_THRESHOLD_METERS = 2;
const WAYPOINT_ARRIVAL_BANNER_MS = 5000;
const POINT_DESCRIPTION_MAX_LENGTH = 1000;

type Hud = {
  speedKmh: number;
  rpm: number;
  distanceM: number;
  elevation: number;
  grade: number;
  panoCount: number;
};

type SensorMode = "keyboard" | "virtual" | "serial";

const SERIAL_STATUS_LABELS: Record<SerialSensorStatus, string> = {
  waiting: "起動待ち",
  pedaling: "受信中",
  stopped: "受信中（ペダル停止）",
  lost: "通信途絶",
  disconnected: "切断",
};

/** 対処が必要な状態だけ、案内と再接続ボタンを出す */
const SERIAL_TROUBLES: Partial<
  Record<SerialSensorStatus, { title: string; advice: string }>
> = {
  lost: {
    title: "ESP32からデータが届いていません",
    advice:
      "接続は残っています。数秒待っても戻らなければ、再接続を押してください。",
  },
  disconnected: {
    title: "ESP32との接続が切れました",
    advice: "USBケーブルを確認してから、再接続を押してください。",
  },
};

type BuiltInRouteId =
  | "osaka-kyoto"
  | "shin-osaka-nara"
  | "esaka-minoh-kayano";

type RouteLoadResult = {
  route: Route;
  routeType: string;
  startLabel?: string;
  goalLabel?: string;
  waypoints: RouteMapMarker[];
};

type RouteMapMarker = {
  lat: number;
  lng: number;
  label?: string;
  /** 到着したときに出す解説 */
  description?: string;
  image?: PointImage;
};

type RouteWaypointProgress = RouteMapMarker & {
  id: string;
  label: string;
  distanceM: number;
};

type RoutePointLabelOverrides = {
  startLabel?: string;
  goalLabel?: string;
  waypointLabels?: string[];
  goalDescription?: string;
  /** waypointLabelsと同じ並び。解説がない経由地は空文字 */
  waypointDescriptions?: string[];
  goalImage?: PointImage;
  /** waypointLabelsと同じ並び。画像がない経由地はnull */
  waypointImages?: Array<PointImage | null>;
};

type RoutePointLabelValues = {
  startLabel: string;
  goalLabel: string;
  waypointLabels: string[];
  goalDescription: string;
  waypointDescriptions: string[];
};

type PointImageDrafts = {
  goal: PointImageDraft | null;
  waypoints: Array<PointImageDraft | null>;
};

type PointLabelEditorState = {
  routeId: string;
  title: string;
  startLabel: string;
  goalLabel: string;
  waypointLabels: string[];
  goalDescription: string;
  waypointDescriptions: string[];
  images: PointImageDrafts;
  defaults: RoutePointLabelValues;
};

const BUILT_IN_ROUTE_WAYPOINTS: Partial<
  Record<BuiltInRouteId, RouteMapMarker[]>
> = {
  "shin-osaka-nara": [
    { lat: 34.70038, lng: 135.54624, label: "蒲生四丁目駅" },
  ],
};

const ROUTE_OPTIONS: Array<{
  id: BuiltInRouteId;
  title: string;
  description: string;
  source: string;
}> = [
  {
    id: "osaka-kyoto",
    title: "大阪・淀川 → 京都御所",
    description: "淀川沿いを北上する約48kmのルート",
    source: "KMZルート",
  },
  {
    id: "shin-osaka-nara",
    title: "新大阪 → 蒲生四丁目 → 奈良",
    description: "蒲生四丁目を経由して奈良へ向かう約39kmのルート",
    source: "Google Routes API",
  },
  {
    id: "esaka-minoh-kayano",
    title: "江坂 → 箕面萱野",
    description: "標高・勾配を確認する北摂のテストルート",
    source: "Routes + Elevation API",
  },
];

function isBuiltInRouteId(routeId: string): routeId is BuiltInRouteId {
  return ROUTE_OPTIONS.some((option) => option.id === routeId);
}

function loadDeletedBuiltInRouteIds(): BuiltInRouteId[] {
  try {
    const storedValue = window.localStorage.getItem(DELETED_BUILT_IN_ROUTES_KEY);
    if (!storedValue) return [];
    const routeIds = JSON.parse(storedValue) as unknown;
    return Array.isArray(routeIds)
      ? routeIds.filter(
          (routeId): routeId is BuiltInRouteId =>
            typeof routeId === "string" && isBuiltInRouteId(routeId)
        )
      : [];
  } catch {
    return [];
  }
}

function saveDeletedBuiltInRouteIds(routeIds: BuiltInRouteId[]): void {
  window.localStorage.setItem(
    DELETED_BUILT_IN_ROUTES_KEY,
    JSON.stringify([...new Set(routeIds)])
  );
}

function loadStringRecord(storageKey: string): Record<string, string> {
  try {
    const storedValue = window.localStorage.getItem(storageKey);
    if (!storedValue) return {};
    const values = JSON.parse(storedValue) as unknown;
    if (!values || typeof values !== "object") return {};

    return Object.fromEntries(
      Object.entries(values).filter(
        (entry): entry is [string, string] =>
          typeof entry[0] === "string" && typeof entry[1] === "string"
      )
    );
  } catch {
    return {};
  }
}

function loadRouteTitles(): Record<string, string> {
  return loadStringRecord(ROUTE_TITLES_KEY);
}

function loadRouteDescriptions(): Record<string, string> {
  return loadStringRecord(ROUTE_DESCRIPTIONS_KEY);
}

function saveRouteTitles(titles: Record<string, string>): void {
  window.localStorage.setItem(ROUTE_TITLES_KEY, JSON.stringify(titles));
}

function saveRouteDescriptions(descriptions: Record<string, string>): void {
  window.localStorage.setItem(
    ROUTE_DESCRIPTIONS_KEY,
    JSON.stringify(descriptions)
  );
}

function normalizePointDescription(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .trim()
    .slice(0, POINT_DESCRIPTION_MAX_LENGTH);
}

function loadRoutePointLabelOverrides(): Record<
  string,
  RoutePointLabelOverrides
> {
  try {
    const storedValue = window.localStorage.getItem(ROUTE_POINT_LABELS_KEY);
    if (!storedValue) return {};
    const values = JSON.parse(storedValue) as unknown;
    if (!values || typeof values !== "object") return {};

    return Object.fromEntries(
      Object.entries(values).flatMap(([routeId, value]) => {
        if (!value || typeof value !== "object") return [];
        const candidate = value as Partial<RoutePointLabelOverrides>;
        return [
          [
            routeId,
            {
              startLabel:
                typeof candidate.startLabel === "string"
                  ? candidate.startLabel
                  : undefined,
              goalLabel:
                typeof candidate.goalLabel === "string"
                  ? candidate.goalLabel
                  : undefined,
              waypointLabels: Array.isArray(candidate.waypointLabels)
                ? candidate.waypointLabels.filter(
                    (label): label is string => typeof label === "string"
                  )
                : undefined,
              goalDescription:
                typeof candidate.goalDescription === "string"
                  ? normalizePointDescription(candidate.goalDescription)
                  : undefined,
              waypointDescriptions: Array.isArray(
                candidate.waypointDescriptions
              )
                ? candidate.waypointDescriptions.map((text: unknown) =>
                    typeof text === "string"
                      ? normalizePointDescription(text)
                      : ""
                  )
                : undefined,
              goalImage: parsePointImage(candidate.goalImage) ?? undefined,
              waypointImages: Array.isArray(candidate.waypointImages)
                ? candidate.waypointImages.map(parsePointImage)
                : undefined,
            },
          ],
        ];
      })
    ) as Record<string, RoutePointLabelOverrides>;
  } catch {
    return {};
  }
}

function saveRoutePointLabelOverrides(
  labels: Record<string, RoutePointLabelOverrides>
): void {
  window.localStorage.setItem(ROUTE_POINT_LABELS_KEY, JSON.stringify(labels));
}

function pointImageIds(overrides?: RoutePointLabelOverrides): string[] {
  return [overrides?.goalImage, ...(overrides?.waypointImages ?? [])].flatMap(
    (image) => (image ? [image.id] : [])
  );
}

function routeWaypointLabel(waypoint: RouteWaypointInput): string {
  return typeof waypoint === "string"
    ? waypoint
    : waypoint.label ??
        `${waypoint.latitude.toFixed(6)},${waypoint.longitude.toFixed(6)}`;
}

function defaultCustomRouteDescription(customRoute: CustomRoute): string {
  return `${routeWaypointLabel(customRoute.request.origin)} → ${routeWaypointLabel(
    customRoute.request.destination
  )}`;
}

function findCustomRoute(
  routeId: string,
  customRoutes: CustomRoute[]
): CustomRoute | undefined {
  return customRoutes.find((candidate) => candidate.id === routeId);
}

function defaultRouteTitle(
  routeId: string,
  customRoutes: CustomRoute[]
): string | undefined {
  return (
    findCustomRoute(routeId, customRoutes)?.route.name ??
    ROUTE_OPTIONS.find((option) => option.id === routeId)?.title
  );
}

function routeTitleParts(title: string | undefined): {
  startLabel: string;
  goalLabel: string;
} {
  const parts = title?.split("→").map((part) => part.trim()) ?? [];
  return {
    startLabel: parts[0] ?? "",
    goalLabel: parts.at(-1) ?? "",
  };
}

function routeDisplayTitle(
  routeId: string,
  customRoutes: CustomRoute[],
  routeTitles: Record<string, string>,
  fallback: string
): string {
  return (
    routeTitles[routeId] ??
    defaultRouteTitle(routeId, customRoutes) ??
    fallback
  );
}

/**
 * パノラマ列の区間設定に使う地点（出発地・経由地・目的地）とルート上の距離。
 * 作成したルートはすべての経由地（赤丸オフも含む）、標準ルートは表示用の経由地を使う
 */
function panoChainSectionPoints(
  result: RouteLoadResult,
  customRoute: CustomRoute | undefined
): PanoChainSectionPoint[] {
  const route = result.route;
  const first = route.points[0];
  const last = route.points[route.points.length - 1];
  const raw: Array<{ label: string; position: google.maps.LatLngLiteral | null }> =
    customRoute
      ? [
          customRoute.request.origin,
          ...customRoute.request.intermediates,
          customRoute.request.destination,
        ].map((waypoint) => ({
          label: routeWaypointLabel(waypoint),
          position:
            typeof waypoint === "string"
              ? null
              : { lat: waypoint.latitude, lng: waypoint.longitude },
        }))
      : [
          { label: result.startLabel ?? "出発地", position: first ?? null },
          ...result.waypoints.map((waypoint, index) => ({
            label: routeWaypointDisplayLabel(waypoint, index),
            position: { lat: waypoint.lat, lng: waypoint.lng },
          })),
          { label: result.goalLabel ?? "目的地", position: last ?? null },
        ];
  const distances = locatePointsOnRoute(
    route,
    raw.map((point) => point.position)
  );
  return raw.map((point, index) => ({
    label: point.label,
    distanceM: distances[index],
  }));
}

/** ルートカードに出すパノラマ列の状態 */
function chainStatusLabel(chain: PanoChain | undefined): string | undefined {
  if (!chain) return undefined;
  const summary = summarizeChain(chain);
  return summary.majorCount > 0
    ? `作成済み・要確認${summary.majorCount}`
    : "作成済み";
}

function loadSelectableRoute(
  routeId: string,
  customRoutes: CustomRoute[]
): Promise<RouteLoadResult> {
  const customRoute = findCustomRoute(routeId, customRoutes);
  if (customRoute) {
    return Promise.resolve({
      route: customRoute.route,
      routeType: customRoute.routeType,
      startLabel: routeWaypointLabel(customRoute.request.origin),
      goalLabel: routeWaypointLabel(customRoute.request.destination),
      waypoints: routeWaypointsFromInputs(customRoute.request.intermediates),
    });
  }

  if (routeId === "osaka-kyoto") {
    return loadRouteFromKmzUrl(routeKmzUrl).then((loadedRoute) => ({
      route: loadedRoute,
      routeType: "KMZルート",
      waypoints: BUILT_IN_ROUTE_WAYPOINTS[routeId] ?? [],
    }));
  }

  return loadGoogleRoutesRoute(routeId as GoogleRouteId).then((result) => ({
    ...result,
    startLabel: ROUTE_OPTIONS.find((option) => option.id === routeId)?.title
      .split("→")[0]
      ?.trim(),
    goalLabel: ROUTE_OPTIONS.find((option) => option.id === routeId)?.title
      .split("→")
      .at(-1)
      ?.trim(),
    waypoints: BUILT_IN_ROUTE_WAYPOINTS[routeId as BuiltInRouteId] ?? [],
  }));
}

function routeWaypointsFromInputs(
  waypoints: RouteWaypointInput[]
): RouteMapMarker[] {
  const markers: RouteMapMarker[] = [];

  waypoints.forEach((waypoint) => {
    if (typeof waypoint === "string") return;
    if (waypoint.showOnMap === false) return; // 赤丸オフの経由地は表示しない
    markers.push({
      lat: waypoint.latitude,
      lng: waypoint.longitude,
      label: waypoint.label,
    });
  });

  return markers;
}

function routeWaypointDisplayLabel(
  waypoint: RouteMapMarker,
  index: number
): string {
  return waypoint.label?.trim() || `経由地${index + 1}`;
}

function distanceAlongRouteAtMarker(
  route: Route,
  marker: RouteMapMarker
): number {
  if (route.points.length === 0) return 0;
  if (route.points.length === 1) return route.points[0].distance;

  const centerLatitude =
    route.points.reduce((sum, point) => sum + point.lat, 0) /
    route.points.length;
  const longitudeScale = Math.cos((centerLatitude * Math.PI) / 180);
  const markerX = marker.lng * longitudeScale;
  const markerY = marker.lat;

  let nearestDistance = route.points[0].distance;
  let nearestDistanceSq = Number.POSITIVE_INFINITY;

  for (let index = 0; index < route.points.length - 1; index++) {
    const start = route.points[index];
    const end = route.points[index + 1];
    const startX = start.lng * longitudeScale;
    const startY = start.lat;
    const endX = end.lng * longitudeScale;
    const endY = end.lat;
    const segmentX = endX - startX;
    const segmentY = endY - startY;
    const segmentLengthSq = segmentX * segmentX + segmentY * segmentY;
    const ratio =
      segmentLengthSq > 0
        ? Math.max(
            0,
            Math.min(
              1,
              ((markerX - startX) * segmentX + (markerY - startY) * segmentY) /
                segmentLengthSq
            )
          )
        : 0;
    const projectedX = startX + segmentX * ratio;
    const projectedY = startY + segmentY * ratio;
    const distanceX = markerX - projectedX;
    const distanceY = markerY - projectedY;
    const distanceSq = distanceX * distanceX + distanceY * distanceY;

    if (distanceSq < nearestDistanceSq) {
      nearestDistanceSq = distanceSq;
      nearestDistance =
        start.distance + (end.distance - start.distance) * ratio;
    }
  }

  return nearestDistance;
}

function buildRouteWaypointProgress(
  route: Route,
  waypoints: RouteMapMarker[]
): RouteWaypointProgress[] {
  return waypoints
    .map((waypoint, index) => ({
      ...waypoint,
      id: `${index}:${waypoint.lat.toFixed(6)}:${waypoint.lng.toFixed(6)}`,
      label: routeWaypointDisplayLabel(waypoint, index),
      distanceM: distanceAlongRouteAtMarker(route, waypoint),
    }))
    .sort((a, b) => a.distanceM - b.distanceM);
}

function defaultRoutePointLabels(
  routeId: string,
  customRoutes: CustomRoute[]
): RoutePointLabelValues {
  const customRoute = findCustomRoute(routeId, customRoutes);
  if (customRoute) {
    return {
      startLabel: routeWaypointLabel(customRoute.request.origin),
      goalLabel: routeWaypointLabel(customRoute.request.destination),
      waypointLabels: routeWaypointsFromInputs(
        customRoute.request.intermediates
      ).map((waypoint) => waypoint.label ?? ""),
      goalDescription: "",
      waypointDescriptions: [],
    };
  }

  const builtInTitle = ROUTE_OPTIONS.find((option) => option.id === routeId)
    ?.title;
  const titleParts = routeTitleParts(builtInTitle);

  return {
    startLabel: titleParts.startLabel,
    goalLabel: titleParts.goalLabel,
    waypointLabels: (
      BUILT_IN_ROUTE_WAYPOINTS[routeId as BuiltInRouteId] ?? []
    ).map((waypoint) => waypoint.label ?? ""),
    goalDescription: "",
    waypointDescriptions: [],
  };
}

function applyPointLabelOverridesToValues(
  defaults: RoutePointLabelValues,
  overrides?: RoutePointLabelOverrides
): RoutePointLabelValues {
  if (!overrides) return defaults;

  return {
    startLabel: overrides.startLabel?.trim() || defaults.startLabel,
    goalLabel: overrides.goalLabel?.trim() || defaults.goalLabel,
    waypointLabels: defaults.waypointLabels.map(
      (label, index) => overrides.waypointLabels?.[index]?.trim() || label
    ),
    goalDescription: overrides.goalDescription ?? "",
    waypointDescriptions: overrides.waypointDescriptions ?? [],
  };
}

function applyPointLabelOverrides(
  routeData: RouteLoadResult,
  overrides?: RoutePointLabelOverrides
): RouteLoadResult {
  if (!overrides) return routeData;

  return {
    ...routeData,
    startLabel: overrides.startLabel?.trim() || routeData.startLabel,
    goalLabel: overrides.goalLabel?.trim() || routeData.goalLabel,
    waypoints: routeData.waypoints.map((waypoint, index) => ({
      ...waypoint,
      label: overrides.waypointLabels?.[index]?.trim() || waypoint.label,
      description: overrides.waypointDescriptions?.[index],
      image: overrides.waypointImages?.[index] ?? undefined,
    })),
  };
}

function withCompletionCount(source: string, routeId: string): string {
  const count = countRouteCompletions(routeId);
  return count > 0 ? `${source}・完走${count}回` : source;
}

export default function App() {
  const [svContainer, setSvContainer] = useState<HTMLDivElement | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [customRoutes, setCustomRoutes] = useState<CustomRoute[]>([]);
  const [refreshingRouteId, setRefreshingRouteId] = useState<string | null>(
    null
  );
  const [storageError, setStorageError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadCustomRoutes()
      .then((routes) => {
        if (!cancelled) setCustomRoutes(routes);
      })
      .catch((error: Error) => {
        if (!cancelled) setStorageError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [deletedBuiltInRouteIds, setDeletedBuiltInRouteIds] = useState<
    BuiltInRouteId[]
  >(loadDeletedBuiltInRouteIds);
  const [rides, setRides] = useState<Ride[]>(loadRides);
  const [routeTitles, setRouteTitles] =
    useState<Record<string, string>>(loadRouteTitles);
  const [routeDescriptions, setRouteDescriptions] = useState<
    Record<string, string>
  >(loadRouteDescriptions);
  const [routePointLabels, setRoutePointLabels] = useState<
    Record<string, RoutePointLabelOverrides>
  >(loadRoutePointLabelOverrides);
  const [routeEditor, setRouteEditor] = useState<{
    routeId: string;
    title: string;
    description: string;
  } | null>(null);
  const [pointLabelEditor, setPointLabelEditor] =
    useState<PointLabelEditorState | null>(null);
  const [creatingRoute, setCreatingRoute] = useState(false);
  const [route, setRoute] = useState<Route | null>(null);
  const [routeStartLabel, setRouteStartLabel] = useState<string | undefined>();
  const [routeGoalLabel, setRouteGoalLabel] = useState<string | undefined>();
  const [routeWaypoints, setRouteWaypoints] = useState<RouteMapMarker[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeType, setRouteType] = useState("");
  const [hud, setHud] = useState<Hud>({
    speedKmh: 0,
    rpm: 0,
    distanceM: 0,
    elevation: 0,
    grade: 0,
    panoCount: 0,
  });
  const [monthlyStreetViewUsage, setMonthlyStreetViewUsage] =
    useState<StreetViewMonthlyUsage>(loadStreetViewMonthlyUsage);
  const [mapsReady, setMapsReady] = useState(false);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [currentArea, setCurrentArea] = useState("住所取得中…");
  const [sensorMode, setSensorMode] = useState<SensorMode>("keyboard");
  const [motionMode, setMotionMode] =
    useState<StreetViewMotionMode>(loadMotionMode);
  const [screenMask, setScreenMask] = useState<StreetViewMask>("none");
  const [motionTrials, setMotionTrials] =
    useState<MotionTrial[]>(loadMotionTrials);
  const [trialStartOpen, setTrialStartOpen] = useState(false);
  const [activeTrial, setActiveTrial] = useState<ActiveTrial | null>(null);
  const [trialSeconds, setTrialSeconds] = useState(0);
  const [trialResult, setTrialResult] = useState<MotionTrialMeasurement | null>(
    null
  );
  const [serialStatus, setSerialStatus] =
    useState<SerialSensorStatus>("disconnected");
  const [serialConnecting, setSerialConnecting] = useState(false);
  const [serialError, setSerialError] = useState<string | null>(null);
  const [virtualTargetRpm, setVirtualTargetRpm] = useState(0);
  const [virtualConnected, setVirtualConnected] = useState(true);
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false);
  const [previewRouteId, setPreviewRouteId] = useState<string | null>(null);
  const [chainEditor, setChainEditor] = useState<{
    routeId: string;
    title: string;
  } | null>(null);
  const [panoChains, setPanoChains] = useState<Record<string, PanoChain>>({});
  const [svUsesChain, setSvUsesChain] = useState(false);
  const [previewRoute, setPreviewRoute] = useState<Route | null>(null);
  const [previewRouteType, setPreviewRouteType] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [dataTransferMessage, setDataTransferMessage] = useState<string | null>(
    null
  );
  const [waypointArrival, setWaypointArrival] = useState<{
    id: string;
    label: string;
  } | null>(null);

  const [arrivalGuide, setArrivalGuide] = useState<ArrivalGuideContent | null>(
    null
  );

  const distanceRef = useRef(0);
  const recorderRef = useRef<RideProgressRecorder | null>(null);
  const rideRecorderRef = useRef<RideRecorder | null>(null);
  const controllerRef = useRef<StreetViewController | null>(null);
  const motionModeRef = useRef<StreetViewMotionMode>(loadMotionMode());
  const trialRecorderRef = useRef<MotionTrialRecorder | null>(null);
  const trialPausedRef = useRef(false);
  const sensorRef = useRef<SensorAdapter | null>(null);
  const serialRef = useRef<SerialSensor | null>(null);
  const virtualRef = useRef<VirtualEsp32Sensor | null>(null);
  const keyboardRef = useRef<KeyboardSensor | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const previousWaypointDistanceRef = useRef(0);
  const reachedWaypointIdsRef = useRef<Set<string>>(new Set());
  const waypointArrivalTimerRef = useRef<number | null>(null);

  const clearWaypointArrivalTimer = useCallback(() => {
    if (waypointArrivalTimerRef.current === null) return;
    window.clearTimeout(waypointArrivalTimerRef.current);
    waypointArrivalTimerRef.current = null;
  }, []);

  const clearArrivals = useCallback(() => {
    clearWaypointArrivalTimer();
    setWaypointArrival(null);
    setArrivalGuide(null);
  }, [clearWaypointArrivalTimer]);

  const removeClosedGuide = useCallback((id: string) => {
    // 閉じている間に次の地点へ着いたときは、新しい解説を残す
    setArrivalGuide((current) => (current?.id === id ? null : current));
  }, []);

  useEffect(() => {
    if (!selectedRouteId) return;

    let cancelled = false;

    loadSelectableRoute(selectedRouteId, customRoutes)
      .then((result) => {
        if (!cancelled) {
          const labeledResult = applyPointLabelOverrides(
            result,
            routePointLabels[selectedRouteId]
          );
          const savedDistance = Math.min(
            loadRouteProgress(selectedRouteId),
            totalDistance(labeledResult.route)
          );
          const savedPoint = getPointAtDistance(
            labeledResult.route,
            savedDistance
          );
          const waypointProgress = buildRouteWaypointProgress(
            labeledResult.route,
            labeledResult.waypoints
          );
          const displayName = routeDisplayTitle(
            selectedRouteId,
            customRoutes,
            routeTitles,
            labeledResult.route.name
          );
          distanceRef.current = savedDistance;
          previousWaypointDistanceRef.current = savedDistance;
          reachedWaypointIdsRef.current = new Set(
            waypointProgress
              .filter(
                (waypoint) =>
                  waypoint.distanceM <=
                  savedDistance + WAYPOINT_ARRIVAL_THRESHOLD_METERS
              )
              .map((waypoint) => waypoint.id)
          );
          clearArrivals();
          setRoute({ ...labeledResult.route, name: displayName });
          setRouteStartLabel(labeledResult.startLabel);
          setRouteGoalLabel(labeledResult.goalLabel);
          setRouteWaypoints(labeledResult.waypoints);
          setRouteType(labeledResult.routeType);
          setHud({
            speedKmh: 0,
            rpm: 0,
            distanceM: savedDistance,
            elevation: savedPoint.elevation,
            grade: savedPoint.grade,
            panoCount: 0,
          });
        }
      })
      .catch((error: Error) => {
        if (!cancelled) setRouteError(error.message);
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    clearArrivals,
    customRoutes,
    routePointLabels,
    routeTitles,
    selectedRouteId,
  ]);

  useEffect(() => {
    if (!previewRouteId) return;

    let cancelled = false;
    setPreviewRoute(null);
    setPreviewRouteType("");
    setPreviewError(null);
    setPreviewLoading(true);

    loadSelectableRoute(previewRouteId, customRoutes)
      .then((result) => {
        if (cancelled) return;
        const labeledResult = applyPointLabelOverrides(
          result,
          routePointLabels[previewRouteId]
        );
        const displayName = routeDisplayTitle(
          previewRouteId,
          customRoutes,
          routeTitles,
          labeledResult.route.name
        );
        setPreviewRoute({ ...labeledResult.route, name: displayName });
        setPreviewRouteType(labeledResult.routeType);
      })
      .catch((error: Error) => {
        if (!cancelled) setPreviewError(error.message);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [customRoutes, previewRouteId, routePointLabels, routeTitles]);

  // ルート一覧: パノラマ列の有無・要確認件数を表示するために読み込む
  useEffect(() => {
    if (selectedRouteId || chainEditor) return;
    let cancelled = false;
    loadPanoChains()
      .then((chains) => {
        if (!cancelled) setPanoChains(chains);
      })
      .catch((error: Error) => {
        if (!cancelled) setStorageError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [chainEditor, selectedRouteId]);

  const loadChainEditorRoute = useCallback(async () => {
    if (!chainEditor) throw new Error("ルートが選択されていません");
    const [result, allSettings] = await Promise.all([
      loadSelectableRoute(chainEditor.routeId, customRoutes),
      loadPanoChainSettings(),
    ]);
    const customRoute = findCustomRoute(chainEditor.routeId, customRoutes);
    const points = panoChainSectionPoints(result, customRoute);
    const segmentCount = Math.max(points.length - 1, 1);
    // 保存済みの設定 → ルート作成時のチェック → 全区間 の順に使う
    const settings: PanoChainSettings = allSettings[chainEditor.routeId] ?? {
      segments:
        customRoute?.panoSegments?.length === segmentCount
          ? customRoute.panoSegments
          : Array.from({ length: segmentCount }, () => true),
      extraRanges: [],
    };
    return { route: result.route, points, settings };
  }, [chainEditor, customRoutes]);

  // Street View 初期化（APIキーがある場合のみ）
  useEffect(() => {
    if (!API_KEY || !route || !selectedRouteId || !svContainer) return;
    let cancelled = false;
    let becameReady = false;
    let addressRequestId = 0;
    let lastAddressDistanceM = Number.NEGATIVE_INFINITY;

    // 修正B（防御）: 一定時間 mapsReady にならない場合はエラー表示して
    // 無言スタックを防ぐ。コントローラ生成に至れば下でクリアする。
    const readyTimeoutId = window.setTimeout(() => {
      if (!cancelled && !becameReady) {
        console.warn(
          "Street View init timed out: mapsReady did not become true within 10s"
        );
        setMapsError(
          "Street Viewの初期化に失敗しました。ルートを選び直してください。"
        );
      }
    }, 10000);

    const updateCurrentArea = async (
      position: google.maps.LatLngLiteral
    ) => {
      const requestId = ++addressRequestId;
      try {
        const area = await reverseGeocodeArea(position);
        if (!cancelled && requestId === addressRequestId) {
          setCurrentArea(area);
        }
      } catch {
        if (!cancelled && requestId === addressRequestId) {
          setCurrentArea("住所取得失敗");
        }
      }
    };

    loadMapsApi(API_KEY)
      .then(async () => {
        if (cancelled) return;
        if (!svContainer) {
          // 修正B: 本来到達しないはずだが、到達した場合は無言で
          // スタックさせず警告を残す。
          console.warn(
            "Street View init aborted: svContainer was not mounted"
          );
          return;
        }
        // 修正C: 即時解決パスでもレイアウト確定後にパノラマを生成し、
        // サイズ0キャンバスによる黒画面を予防する。
        await new Promise(requestAnimationFrame);
        if (cancelled) return;

        // 確認済みのパノラマ列があれば、走行中の探索をせずそれを再生する
        // 読み込めない場合も、探索方式で走れるようにする
        const panoChain = await loadPanoChain(selectedRouteId).catch(
          (error: Error) => {
            console.warn(error.message);
            return null;
          }
        );
        if (cancelled) return;
        const chainEntries =
          panoChain && !isChainStale(panoChain, route)
            ? panoChain.entries
            : null;

        const startDistance = distanceRef.current;
        const controller = new StreetViewController(
          svContainer,
          route,
          startDistance,
          (panoDistance, position, options) => {
            if (options?.billed) {
              setMonthlyStreetViewUsage(recordStreetViewUsage());
            }
            if (
              options?.initial ||
              panoDistance - lastAddressDistanceM >=
                ADDRESS_UPDATE_INTERVAL_METERS
            ) {
              lastAddressDistanceM = panoDistance;
              void updateCurrentArea(position);
            }
          },
          chainEntries,
          panoChain?.ranges,
          panoChain
            ? { panos: panoChain.excluded, spots: panoChain.excludedSpots }
            : undefined
        );
        controller.setMotionMode(motionModeRef.current);
        controller.onMaskChange = setScreenMask;
        controllerRef.current = controller;
        if (new URLSearchParams(window.location.search).has("debug")) {
          // 検証用: DevToolsで copy(bikeSvDiagnostics()) するとステップ履歴を取得できる
          (
            window as Window & {
              bikeSvDiagnostics?: () => StreetViewDiagnosticEntry[];
            }
          ).bikeSvDiagnostics = () => controller.diagnostics;
        }
        controller.ready.then((found) => {
          if (cancelled || controllerRef.current !== controller) return;
          becameReady = true;
          setSvUsesChain(controller.usesChain);
          window.clearTimeout(readyTimeoutId);
          if (found) {
            setMapsReady(true);
            return;
          }
          setMapsError(
            "ルート周辺のStreet Viewが見つかりませんでした。少し進めるか、別ルートを選んでください。"
          );
        });
      })
      .catch((e: Error) => {
        becameReady = true;
        window.clearTimeout(readyTimeoutId);
        setMapsError(e.message);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(readyTimeoutId);
      controllerRef.current?.destroy();
      controllerRef.current = null;
    };
  }, [route, selectedRouteId, svContainer]);

  // センサー＋走行ループ
  useEffect(() => {
    if (!route || !selectedRouteId) return;
    const recorder = new RideProgressRecorder(
      selectedRouteId,
      totalDistance(route)
    );
    recorderRef.current = recorder;
    const rideRecorder = new RideRecorder({
      routeId: selectedRouteId,
      routeName: route.name,
      routeTotalM: totalDistance(route),
    });
    rideRecorderRef.current = rideRecorder;
    const saveOnLeave = () => {
      recorder.flush();
      rideRecorder.flush();
    };
    const saveWhenHidden = () => {
      if (document.visibilityState === "hidden") saveOnLeave();
    };
    document.addEventListener("visibilitychange", saveWhenHidden);
    window.addEventListener("pagehide", saveOnLeave);

    const keyboard = new KeyboardSensor();
    keyboard.onReset = () => {
      setResetConfirmationOpen(true);
    };
    keyboard.start();
    keyboardRef.current = keyboard;
    sensorRef.current = keyboard;

    const wakeLock = new ScreenWakeLock();
    let rafId = 0;
    let lastT = performance.now();
    const loop = (t: number) => {
      const dt = Math.min((t - lastT) / 1000, 0.5);
      lastT = t;

      const sensor = sensorRef.current ?? keyboard;
      const currentPoint = getPointAtDistance(route, distanceRef.current);
      const speed = sensor.getSpeedMps() * gradeFactor(currentPoint.grade);
      const speedKmh = speed * 3.6;
      const routeDistanceMeters = totalDistance(route);
      const previousDistance = distanceRef.current;
      distanceRef.current = Math.min(
        distanceRef.current + speed * dt,
        routeDistanceMeters
      );
      const p: RoutePoint = getPointAtDistance(route, distanceRef.current);
      recorder.update(distanceRef.current, speed > 0, t);
      const advancedM = distanceRef.current - previousDistance;
      wakeLock.update(advancedM > 0, t);
      const input: RideInput =
        sensor === keyboard
          ? "keyboard"
          : sensor === virtualRef.current
            ? "virtual"
            : "serial";
      rideRecorder.update({ seconds: dt, advancedM, input }, Date.now());
      if (serialRef.current) setSerialStatus(serialRef.current.getStatus());

      const ctrl = controllerRef.current;
      ctrl?.setTarget(distanceRef.current);
      const trialRecorder = trialRecorderRef.current;
      if (trialRecorder && ctrl && !trialPausedRef.current) {
        trialRecorder.update({
          seconds: dt,
          advancedM,
          lagM: ctrl.lagMeters,
          stats: ctrl.motionStats,
        });
        setTrialSeconds(Math.floor(trialRecorder.seconds));
      }

      setHud({
        speedKmh,
        rpm: sensor.getRpm(),
        distanceM: distanceRef.current,
        elevation: p.elevation,
        grade: p.grade,
        panoCount: ctrl?.panoStepCount ?? 0,
      });
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      wakeLock.destroy();
      document.removeEventListener("visibilitychange", saveWhenHidden);
      window.removeEventListener("pagehide", saveOnLeave);
      // ループが最後に受け取った距離を保存する（ルート変更時はrefが先に0へ戻る）
      saveOnLeave();
      recorderRef.current = null;
      rideRecorderRef.current = null;
      keyboard.stop();
      keyboardRef.current = null;
      virtualRef.current?.stop();
      serialRef.current?.stop();
    };
  }, [route, selectedRouteId]);

  const { goalDescription, goalImage } =
    (selectedRouteId ? routePointLabels[selectedRouteId] : undefined) ?? {};
  const routeWaypointProgress = useMemo(
    () => (route ? buildRouteWaypointProgress(route, routeWaypoints) : []),
    [route, routeWaypoints]
  );
  const nextWaypoint = useMemo(
    () =>
      routeWaypointProgress.find(
        (waypoint) =>
          waypoint.distanceM - hud.distanceM >
          WAYPOINT_ARRIVAL_THRESHOLD_METERS
      ),
    [hud.distanceM, routeWaypointProgress]
  );

  useEffect(() => {
    if (!route) {
      previousWaypointDistanceRef.current = hud.distanceM;
      return;
    }

    const previousDistance = previousWaypointDistanceRef.current;
    const currentDistance = hud.distanceM;

    if (
      currentDistance + WAYPOINT_ARRIVAL_THRESHOLD_METERS <
      previousDistance
    ) {
      reachedWaypointIdsRef.current = new Set();
      clearArrivals();
    }

    const arrivedWaypoint = routeWaypointProgress.find((waypoint) => {
      if (reachedWaypointIdsRef.current.has(waypoint.id)) return false;

      return (
        previousDistance <
          waypoint.distanceM - WAYPOINT_ARRIVAL_THRESHOLD_METERS &&
        currentDistance >=
          waypoint.distanceM - WAYPOINT_ARRIVAL_THRESHOLD_METERS
      );
    });

    if (arrivedWaypoint) {
      reachedWaypointIdsRef.current.add(arrivedWaypoint.id);
      clearWaypointArrivalTimer();
      setWaypointArrival({
        id: arrivedWaypoint.id,
        label: arrivedWaypoint.label,
      });
      waypointArrivalTimerRef.current = window.setTimeout(() => {
        setWaypointArrival(null);
        waypointArrivalTimerRef.current = null;
      }, WAYPOINT_ARRIVAL_BANNER_MS);
      if (arrivedWaypoint.description || arrivedWaypoint.image) {
        setArrivalGuide({
          id: arrivedWaypoint.id,
          title: arrivedWaypoint.label,
          description: arrivedWaypoint.description ?? "",
          image: arrivedWaypoint.image,
          panoCount: hud.panoCount,
        });
      }
    }

    const totalM = totalDistance(route);
    if (
      (goalDescription || goalImage) &&
      !isGoalDistance(previousDistance, totalM) &&
      isGoalDistance(currentDistance, totalM)
    ) {
      setArrivalGuide({
        id: "goal",
        title: routeGoalLabel || "ゴール",
        description: goalDescription ?? "",
        image: goalImage,
        panoCount: hud.panoCount,
      });
    }

    previousWaypointDistanceRef.current = currentDistance;
  }, [
    clearArrivals,
    clearWaypointArrivalTimer,
    goalDescription,
    goalImage,
    hud.distanceM,
    hud.panoCount,
    route,
    routeGoalLabel,
    routeWaypointProgress,
  ]);

  useEffect(() => {
    return () => {
      clearWaypointArrivalTimer();
    };
  }, [clearWaypointArrivalTimer]);

  const connectSerial = async () => {
    if (serialConnecting) return;
    const ride = keyboardRef.current;
    const existing = serialRef.current;
    const serial = existing ?? new SerialSensor();
    setSerialConnecting(true);
    setSerialError(null);
    try {
      await (existing ? serial.reconnect() : serial.start());
      // 接続を待つ間にルートを離れたり、別の入力へ切り替えたりした場合
      if (keyboardRef.current !== ride || serialRef.current !== existing) {
        void serial.stop();
        return;
      }
      virtualRef.current?.stop();
      serialRef.current = serial;
      sensorRef.current = serial;
      setSerialStatus(serial.getStatus());
      setSensorMode("serial");
    } catch (e) {
      if (
        keyboardRef.current === ride &&
        serialRef.current === existing &&
        !isPortSelectionCancelled(e)
      ) {
        setSerialError((e as Error).message);
      }
    } finally {
      setSerialConnecting(false);
    }
  };

  const useKeyboardSensor = () => {
    virtualRef.current?.stop();
    serialRef.current?.stop();
    serialRef.current = null;
    setSerialError(null);
    sensorRef.current = keyboardRef.current;
    setSensorMode("keyboard");
  };

  const useVirtualEsp32 = () => {
    serialRef.current?.stop();
    serialRef.current = null;
    setSerialError(null);
    const virtual = new VirtualEsp32Sensor();
    virtual.start();
    virtual.setTargetRpm(60);
    virtualRef.current = virtual;
    sensorRef.current = virtual;
    setVirtualTargetRpm(60);
    setVirtualConnected(true);
    setSensorMode("virtual");
  };

  const adjustVirtualRpm = (delta: number) => {
    const virtual = virtualRef.current;
    if (!virtual) return;
    virtual.adjustTargetRpm(delta);
    setVirtualTargetRpm(virtual.getTargetRpm());
  };

  const stopVirtualPedaling = () => {
    virtualRef.current?.setTargetRpm(0);
    setVirtualTargetRpm(0);
  };

  const toggleVirtualConnection = () => {
    const virtual = virtualRef.current;
    if (!virtual) return;
    const connected = !virtual.isConnected();
    virtual.setConnected(connected);
    setVirtualConnected(connected);
  };

  const selectRoute = (routeId: string) => {
    setRoute(null);
    setRouteStartLabel(undefined);
    setRouteGoalLabel(undefined);
    setRouteWaypoints([]);
    setRouteError(null);
    setRouteLoading(true);
    setMapsReady(false);
    setMapsError(null);
    setRouteType("");
    setCurrentArea("住所取得中…");
    distanceRef.current = 0;
    setSelectedRouteId(routeId);
  };

  const openRoutePreview = (routeId: string) => {
    setPreviewRouteId(routeId);
  };

  const closeRoutePreview = () => {
    setPreviewRouteId(null);
    setPreviewRoute(null);
    setPreviewRouteType("");
    setPreviewError(null);
    setPreviewLoading(false);
  };

  const openChainEditor = (routeId: string, title: string) => {
    setChainEditor({ routeId, title });
  };

  const openPointLabelEdit = (routeId: string, title: string) => {
    const defaults = defaultRoutePointLabels(routeId, customRoutes);
    const values = applyPointLabelOverridesToValues(
      defaults,
      routePointLabels[routeId]
    );

    setPointLabelEditor({
      routeId,
      title,
      startLabel: values.startLabel,
      goalLabel: values.goalLabel,
      waypointLabels: values.waypointLabels,
      goalDescription: values.goalDescription,
      waypointDescriptions: values.waypointDescriptions,
      images: {
        goal: routePointLabels[routeId]?.goalImage ?? null,
        waypoints: values.waypointLabels.map(
          (_, index) =>
            routePointLabels[routeId]?.waypointImages?.[index] ?? null
        ),
      },
      defaults,
    });
  };

  /** 保存できなければ例外にする（編集画面が開いたまま理由を表示する） */
  const savePointLabelEdit = async (
    values: RoutePointLabelValues,
    drafts: PointImageDrafts
  ) => {
    if (!pointLabelEditor) return;
    const { images, newIds } = await storeDrafts([
      drafts.goal,
      ...drafts.waypoints,
    ]);
    const [goalImage, ...waypointImages] = images;
    const previousIds = pointImageIds(
      routePointLabels[pointLabelEditor.routeId]
    );

    const nextLabels = { ...routePointLabels };
    const startLabel = values.startLabel.trim();
    const goalLabel = values.goalLabel.trim();
    const waypointLabels = values.waypointLabels.map((label) => label.trim());
    const nextOverride: RoutePointLabelOverrides = {};

    if (startLabel && startLabel !== pointLabelEditor.defaults.startLabel) {
      nextOverride.startLabel = startLabel;
    }

    if (goalLabel && goalLabel !== pointLabelEditor.defaults.goalLabel) {
      nextOverride.goalLabel = goalLabel;
    }

    const waypointOverrides = waypointLabels.map((label, index) =>
      label && label !== pointLabelEditor.defaults.waypointLabels[index]
        ? label
        : ""
    );
    if (waypointOverrides.some(Boolean)) {
      nextOverride.waypointLabels = waypointOverrides;
    }

    const goalDescription = normalizePointDescription(values.goalDescription);
    if (goalDescription) nextOverride.goalDescription = goalDescription;

    const waypointDescriptions = values.waypointDescriptions.map(
      normalizePointDescription
    );
    if (waypointDescriptions.some(Boolean)) {
      nextOverride.waypointDescriptions = waypointDescriptions;
    }

    if (goalImage) nextOverride.goalImage = goalImage;
    if (waypointImages.some(Boolean)) {
      nextOverride.waypointImages = waypointImages;
    }

    if (Object.keys(nextOverride).length > 0) {
      nextLabels[pointLabelEditor.routeId] = nextOverride;
    } else {
      delete nextLabels[pointLabelEditor.routeId];
    }

    try {
      saveRoutePointLabelOverrides(nextLabels);
    } catch (error) {
      await deletePointImages(newIds);
      throw error;
    }
    const usedIds = new Set(pointImageIds(nextOverride));
    void deletePointImages(previousIds.filter((id) => !usedIds.has(id)));
    setRoutePointLabels(nextLabels);
    setPointLabelEditor(null);
  };

  const cancelPointLabelEdit = () => {
    setPointLabelEditor(null);
  };

  const handleCreatedRoute = (customRoute: CustomRoute) => {
    setCustomRoutes((routes) => [customRoute, ...routes]);
    setCreatingRoute(false);
    selectRoute(customRoute.id);
  };

  const removeCustomRoute = async (routeId: string) => {
    try {
      await deleteCustomRoute(routeId);
    } catch (error) {
      // 保存側に残っているので、一覧や進捗も消さない
      setStorageError((error as Error).message);
      return;
    }
    Promise.all([
      deletePanoChain(routeId),
      deletePanoChainSettings(routeId),
    ]).catch((error: Error) => setStorageError(error.message));
    void deletePointImages(pointImageIds(routePointLabels[routeId]));
    clearRouteProgress(routeId);
    const { [routeId]: _deletedTitle, ...nextTitles } = routeTitles;
    const { [routeId]: _deletedDescription, ...nextDescriptions } =
      routeDescriptions;
    const { [routeId]: _deletedPointLabels, ...nextPointLabels } =
      routePointLabels;
    saveRouteTitles(nextTitles);
    saveRouteDescriptions(nextDescriptions);
    saveRoutePointLabelOverrides(nextPointLabels);
    setRouteTitles(nextTitles);
    setRouteDescriptions(nextDescriptions);
    setRoutePointLabels(nextPointLabels);
    setCustomRoutes((routes) =>
      routes.filter((customRoute) => customRoute.id !== routeId)
    );
  };

  const removeRouteFromList = (routeId: string) => {
    const shouldDelete = window.confirm(
      "このルートを削除しますか？\n保存済みの走行進捗も削除されます。"
    );

    if (!shouldDelete) {
      return;
    }

    if (isBuiltInRouteId(routeId)) {
      const nextRouteIds = [...deletedBuiltInRouteIds, routeId];
      saveDeletedBuiltInRouteIds(nextRouteIds);
      setDeletedBuiltInRouteIds(nextRouteIds);
      clearRouteProgress(routeId);
      return;
    }

    void removeCustomRoute(routeId);
  };

  const restoreBuiltInRoutes = () => {
    saveDeletedBuiltInRouteIds([]);
    setDeletedBuiltInRouteIds([]);
  };

  const retryLoadStorage = async () => {
    setStorageError(null);
    try {
      setCustomRoutes(await loadCustomRoutes());
      setPanoChains(await loadPanoChains());
    } catch (error) {
      setStorageError((error as Error).message);
    }
  };

  const refreshLocalDataState = async () => {
    setCustomRoutes(await loadCustomRoutes());
    setDeletedBuiltInRouteIds(loadDeletedBuiltInRouteIds());
    setRides(loadRides());
    setRouteTitles(loadRouteTitles());
    setRouteDescriptions(loadRouteDescriptions());
    setRoutePointLabels(loadRoutePointLabelOverrides());
    setMonthlyStreetViewUsage(loadStreetViewMonthlyUsage());
    setMotionMode(loadMotionMode());
    motionModeRef.current = loadMotionMode();
    setRouteEditor(null);
    setPointLabelEditor(null);
  };

  const refreshRoute = async (routeId: string) => {
    const current = findCustomRoute(routeId, customRoutes);
    if (!current || refreshingRouteId) return;
    const hasChain = Boolean(panoChains[routeId]);
    if (
      !window.confirm(
        `「${current.route.name}」の経路を、入力した地点から取得し直しますか？\n走行進捗は新しい経路の最寄り地点に合わせます。${
          hasChain ? "\nパノラマ列は作り直しが必要になります。" : ""
        }`
      )
    ) {
      return;
    }

    setRefreshingRouteId(routeId);
    setDataTransferMessage(null);
    setStorageError(null);
    try {
      const { customRoute, warning } = await refetchCustomRoute(current);
      const oldKm = totalDistance(current.route) / 1000;
      const newKm = totalDistance(customRoute.route) / 1000;
      // 経路や移動手段が大きく変わるときは、置き換える前に確かめる
      if (
        (Math.abs(newKm - oldKm) > oldKm * 0.02 ||
          customRoute.routeType !== current.routeType) &&
        !window.confirm(
          `以前と違う経路が見つかりました。\n${current.routeType} ${oldKm.toFixed(
            2
          )} km → ${customRoute.routeType} ${newKm.toFixed(2)} km\n${
            warning ? `${warning}\n` : ""
          }置き換えますか？`
        )
      ) {
        return;
      }
      const progress = remapProgress(
        current.route,
        customRoute.route,
        loadRouteProgress(routeId)
      );
      await putCustomRoute(customRoute);
      clearRouteProgress(routeId);
      if (progress > 0) saveRouteProgress(routeId, progress);
      setCustomRoutes((routes) =>
        routes.map((route) => (route.id === routeId ? customRoute : route))
      );
      setDataTransferMessage(
        `「${customRoute.route.name}」の経路を取得し直しました（${newKm.toFixed(2)} km）。`
      );
    } catch (error) {
      setStorageError(
        `経路を取得し直せませんでした。以前の経路はそのまま残っています: ${
          (error as Error).message
        }`
      );
    } finally {
      setRefreshingRouteId(null);
    }
  };

  /** 移行データのルートを、このPCに無いものだけ取得し直して保存する */
  const importTransferRoutes = async (routes: TransferRoute[]) => {
    const existingIds = new Set(
      (await loadCustomRoutes()).map((route) => route.id)
    );
    const failures: string[] = [];
    let importedCount = 0;
    // 追加したものが先頭に来るため、後ろから保存して元の並びを保つ
    for (const { panoChainSettings, ...route } of routes.toReversed()) {
      if (existingIds.has(route.id)) continue;
      try {
        const { customRoute } = await refetchCustomRoute({
          ...route,
          route: { name: route.request.name, intervalMeters: 50, points: [] },
          routeType: "自転車ルート",
        });
        if (panoChainSettings) {
          await savePanoChainSettings(route.id, panoChainSettings);
        }
        await putCustomRoute(customRoute);
        importedCount += 1;
      } catch (error) {
        failures.push(`${route.request.name}（${(error as Error).message}）`);
      }
    }
    return { importedCount, failures };
  };

  const exportLocalData = async () => {
    let exportData;
    let missingImageCount: number;
    try {
      // 画面の一覧は読み込みに失敗していることがあるため、保存先から読み直す
      const [routes, settings] = await Promise.all([
        loadCustomRoutes(),
        loadPanoChainSettings(),
      ]);
      const { images, missingCount } = await exportPointImages(
        Object.values(loadRoutePointLabelOverrides()).flatMap(pointImageIds)
      );
      missingImageCount = missingCount;
      exportData = exportAppData(
        window.localStorage,
        toTransferRoutes(routes, settings),
        images
      );
    } catch (error) {
      setDataTransferMessage(
        `書き出しに失敗しました: ${(error as Error).message}`
      );
      return;
    }
    const fileContent = serializeAppDataExport(exportData);
    const blob = new Blob([fileContent], { type: "application/json" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = appDataExportFilename();
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    setDataTransferMessage(
      `ルート${exportData.routes?.length ?? 0}件と設定${
        Object.keys(exportData.items).length
      }件、画像${
        Object.keys(exportData.images ?? {}).length
      }件を書き出しました。${
        missingImageCount > 0
          ? `見つからない画像${missingImageCount}件は含めていません。`
          : ""
      }`
    );
  };

  const openImportDialog = () => {
    importInputRef.current?.click();
  };

  const importLocalData = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    const shouldImport = window.confirm(
      "移行データを読み込みますか？\n同じ項目は上書きされますが、読み込み前のデータはブラウザ内にバックアップします。"
    );
    if (!shouldImport) return;

    try {
      const text = await file.text();
      const exportData = parseAppDataExport(text);
      // 画像のない解説が残らないよう、画像を先に保存する
      await importPointImages(exportData.images ?? {});
      const result = importAppData(window.localStorage, exportData);
      setDataTransferMessage("ルートを取得しています…");
      const routes = await importTransferRoutes(exportData.routes ?? []);
      await refreshLocalDataState();
      setDataTransferMessage(
        `ルート${routes.importedCount}件と設定${result.importedCount}件を読み込みました。${
          routes.failures.length > 0
            ? `取得できなかったルート: ${routes.failures.join("、")}。同じファイルを読み込み直すと、残りだけをやり直します。`
            : ""
        }`
      );
    } catch (error) {
      setDataTransferMessage(
        `読み込みに失敗しました: ${(error as Error).message}`
      );
    }
  };

  const startRouteEdit = (
    routeId: string,
    currentTitle: string,
    currentDescription: string
  ) => {
    setRouteEditor({
      routeId,
      title: currentTitle,
      description: currentDescription,
    });
  };

  const saveRouteEdit = (
    routeId: string,
    defaultTitle: string,
    defaultDescription: string
  ) => {
    if (!routeEditor || routeEditor.routeId !== routeId) return;

    const nextTitles = { ...routeTitles };
    const nextDescriptions = { ...routeDescriptions };
    const nextTitle = routeEditor.title.trim();
    const nextDescription = routeEditor.description.trim();

    if (!nextTitle || nextTitle === defaultTitle) {
      delete nextTitles[routeId];
    } else {
      nextTitles[routeId] = nextTitle;
    }

    if (!nextDescription || nextDescription === defaultDescription) {
      delete nextDescriptions[routeId];
    } else {
      nextDescriptions[routeId] = nextDescription;
    }

    saveRouteTitles(nextTitles);
    saveRouteDescriptions(nextDescriptions);
    setRouteTitles(nextTitles);
    setRouteDescriptions(nextDescriptions);
    setRouteEditor(null);
  };

  const cancelRouteEdit = () => {
    setRouteEditor(null);
  };

  const returnToRouteSelection = () => {
    if (
      activeTrial &&
      !window.confirm("酔いの比較を計測中です。記録せずにルートを離れますか？")
    ) {
      return;
    }
    clearTrial();
    // 最初の画面で、いま走った分まで表示できるようにする
    recorderRef.current?.flush();
    rideRecorderRef.current?.flush();
    setRides(loadRides());
    if (
      route &&
      selectedRouteId &&
      isGoalDistance(distanceRef.current, totalDistance(route))
    ) {
      // 完走は履歴に残っているので、次回は最初から走れるようにする
      recorderRef.current?.reset();
      clearRouteProgress(selectedRouteId);
    }
    controllerRef.current?.destroy();
    controllerRef.current = null;
    serialRef.current?.stop();
    serialRef.current = null;
    virtualRef.current?.stop();
    virtualRef.current = null;
    sensorRef.current = null;
    distanceRef.current = 0;
    previousWaypointDistanceRef.current = 0;
    reachedWaypointIdsRef.current = new Set();
    clearArrivals();
    setRoute(null);
    setRouteStartLabel(undefined);
    setRouteGoalLabel(undefined);
    setRouteWaypoints([]);
    setRouteLoading(false);
    setRouteError(null);
    setRouteType("");
    setSelectedRouteId(null);
    setSensorMode("keyboard");
    setSerialError(null);
    setVirtualTargetRpm(0);
    setVirtualConnected(true);
    setResetConfirmationOpen(false);
  };

  const changeMotionMode = (next: StreetViewMotionMode) => {
    setMotionMode(next);
    motionModeRef.current = next;
    window.localStorage.setItem(MOTION_MODE_KEY, next);
    controllerRef.current?.setMotionMode(next);
  };

  const startTrial = (mode: StreetViewMotionMode) => {
    if (!route || !selectedRouteId) return;
    changeMotionMode(mode);
    trialRecorderRef.current = new MotionTrialRecorder();
    trialPausedRef.current = false;
    setTrialSeconds(0);
    setActiveTrial({
      startedAt: new Date().toISOString(),
      mode,
      routeId: selectedRouteId,
      routeName: route.name,
      startDistanceM: Math.round(distanceRef.current),
      usesChain: svUsesChain,
    });
    setTrialStartOpen(false);
  };

  const finishTrial = () => {
    const recorder = trialRecorderRef.current;
    if (!recorder) return;
    trialPausedRef.current = true;
    recorder.pause();
    setTrialResult(recorder.measurement());
  };

  const resumeTrial = () => {
    trialPausedRef.current = false;
    setTrialResult(null);
  };

  const clearTrial = () => {
    trialRecorderRef.current = null;
    trialPausedRef.current = false;
    setActiveTrial(null);
    setTrialResult(null);
    setTrialStartOpen(false);
  };

  const updateTrials = (trials: MotionTrial[]): boolean => {
    try {
      saveMotionTrials(trials);
    } catch (error) {
      alert(`記録を保存できませんでした。\n${(error as Error).message}`);
      return false;
    }
    setMotionTrials(trials);
    return true;
  };

  const saveTrial = (answers: MotionTrialAnswers) => {
    if (!activeTrial || !trialResult) return;
    const saved = updateTrials([
      ...motionTrials,
      { id: crypto.randomUUID(), ...activeTrial, ...trialResult, ...answers },
    ]);
    if (saved) clearTrial();
  };

  const deleteTrial = (id: string) => {
    if (!window.confirm("この記録を削除しますか？")) return;
    updateTrials(motionTrials.filter((trial) => trial.id !== id));
  };

  const confirmReset = () => {
    if (!route) return;
    distanceRef.current = 0;
    recorderRef.current?.reset();
    previousWaypointDistanceRef.current = 0;
    reachedWaypointIdsRef.current = new Set();
    clearArrivals();
    if (selectedRouteId) clearRouteProgress(selectedRouteId);
    keyboardRef.current?.stopPedaling();
    virtualRef.current?.setTargetRpm(0);
    setVirtualTargetRpm(0);
    controllerRef.current?.reset(0);
    setResetConfirmationOpen(false);
  };

  /** 途中まで走ったルートのうち、最後に走ったもの */
  const findResumableRide = (): ResumableRide | null => {
    for (const ride of rides) {
      const customRoute = findCustomRoute(ride.routeId, customRoutes);
      const builtInRoute = ROUTE_OPTIONS.find(
        ({ id }) => id === ride.routeId && !deletedBuiltInRouteIds.includes(id)
      );
      if (!customRoute && !builtInRoute) continue;
      const totalM = customRoute
        ? totalDistance(customRoute.route)
        : ride.routeTotalM;
      const progressM = loadRouteProgress(ride.routeId);
      if (progressM <= 0 || isGoalDistance(progressM, totalM)) continue;
      return {
        routeId: ride.routeId,
        title:
          routeTitles[ride.routeId] ??
          customRoute?.route.name ??
          builtInRoute?.title ??
          ride.routeName,
        lastRodeAt: ride.endedAt,
        progressM,
        totalM,
      };
    }
    return null;
  };

  if (!selectedRouteId && creatingRoute) {
    return (
      <RouteCreator
        onCancel={() => setCreatingRoute(false)}
        onCreated={handleCreatedRoute}
      />
    );
  }

  if (!selectedRouteId) {
    const visibleRouteOptions = ROUTE_OPTIONS.filter(
      (option) => !deletedBuiltInRouteIds.includes(option.id)
    );
    return (
      <div className="route-selection" key="route-selection">
        <div className="route-selection-panel">
          <p className="route-selection-kicker">BIKE STREET VIEW</p>
          <h1>走行するルートを選択</h1>
          {storageError && (
            <div className="storage-error" role="alert">
              <p>{storageError}</p>
              <button className="secondary-button" onClick={retryLoadStorage}>
                再読み込み
              </button>
            </div>
          )}
          <RideSummary
            rides={rides}
            resumable={findResumableRide()}
            onResume={selectRoute}
          />
          <button
            className="create-route-button"
            onClick={() => setCreatingRoute(true)}
          >
            ＋ 新しいルートを作成
          </button>
          <div className="data-transfer-panel">
            <div>
              <strong>Mac / Windows データ移行</strong>
              <p>
                作成したルートの地点、区間の設定、ルート名、到着時の解説と画像、進捗、完走履歴、走行の記録をJSONで引き継げます。経路は読み込み時に取得し直すため、移行先にもAPIキーが必要です。
              </p>
            </div>
            <div className="data-transfer-actions">
              <button onClick={exportLocalData}>移行データを書き出し</button>
              <button className="secondary-button" onClick={openImportDialog}>
                移行データを読み込み
              </button>
            </div>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={importLocalData}
            />
            {dataTransferMessage && <p>{dataTransferMessage}</p>}
          </div>
          {deletedBuiltInRouteIds.length > 0 && (
            <button
              className="restore-route-button"
              onClick={restoreBuiltInRoutes}
            >
              標準ルートを復元
            </button>
          )}
          <StreetViewUsageSummary usage={monthlyStreetViewUsage} />
          <div className="route-options">
            {visibleRouteOptions.map((option) => (
              <RouteCard
                key={option.id}
                routeId={option.id}
                defaultTitle={option.title}
                title={routeTitles[option.id] ?? option.title}
                source={withCompletionCount(option.source, option.id)}
                defaultDescription={option.description}
                description={
                  routeDescriptions[option.id] ?? option.description
                }
                editorValue={
                  routeEditor?.routeId === option.id
                    ? routeEditor
                    : null
                }
                onSelect={selectRoute}
                onPreview={openRoutePreview}
                onEditPoints={openPointLabelEdit}
                chainStatus={chainStatusLabel(panoChains[option.id])}
                onOpenChain={API_KEY ? openChainEditor : undefined}
                onDelete={removeRouteFromList}
                onStartEdit={startRouteEdit}
                onChangeEdit={(editor) =>
                  setRouteEditor({ routeId: option.id, ...editor })
                }
                onSaveEdit={saveRouteEdit}
                onCancelEdit={cancelRouteEdit}
              />
            ))}
            {customRoutes.map((customRoute) => (
              <RouteCard
                key={customRoute.id}
                routeId={customRoute.id}
                defaultTitle={customRoute.route.name}
                title={routeTitles[customRoute.id] ?? customRoute.route.name}
                source={withCompletionCount(
                  `保存済み・${customRoute.routeType}`,
                  customRoute.id
                )}
                defaultDescription={defaultCustomRouteDescription(customRoute)}
                description={
                  routeDescriptions[customRoute.id] ??
                  defaultCustomRouteDescription(customRoute)
                }
                editorValue={
                  routeEditor?.routeId === customRoute.id
                    ? routeEditor
                    : null
                }
                onSelect={selectRoute}
                onPreview={openRoutePreview}
                onEditPoints={openPointLabelEdit}
                chainStatus={chainStatusLabel(panoChains[customRoute.id])}
                refreshLabel={
                  refreshingRouteId === customRoute.id
                    ? "取得中…"
                    : needsRouteRefresh(customRoute)
                      ? "経路を更新（推奨）"
                      : "経路を更新"
                }
                refreshDisabled={refreshingRouteId !== null}
                onRefresh={refreshRoute}
                onOpenChain={API_KEY ? openChainEditor : undefined}
                onDelete={removeRouteFromList}
                onStartEdit={startRouteEdit}
                onChangeEdit={(editor) =>
                  setRouteEditor({ routeId: customRoute.id, ...editor })
                }
                onSaveEdit={saveRouteEdit}
                onCancelEdit={cancelRouteEdit}
              />
            ))}
          </div>
        </div>
        {previewRouteId && (
          <RoutePreviewDialog
            route={previewRoute}
            routeType={previewRouteType}
            loading={previewLoading}
            error={previewError}
            onClose={closeRoutePreview}
          />
        )}
        {chainEditor && API_KEY && (
          <PanoChainEditor
            apiKey={API_KEY}
            routeId={chainEditor.routeId}
            title={chainEditor.title}
            loadRoute={loadChainEditorRoute}
            onClose={() => setChainEditor(null)}
          />
        )}
        {pointLabelEditor && (
          <PointLabelEditorDialog
            editor={pointLabelEditor}
            onSave={savePointLabelEdit}
            onCancel={cancelPointLabelEdit}
          />
        )}
      </div>
    );
  }

  if (!route || routeLoading) {
    return (
      <div className="app" key="route-loading">
        <div className="placeholder">
          <h2>{routeError ? "ルート読み込み失敗" : "ルート準備中…"}</h2>
          {routeError && <p>{routeError}</p>}
          {routeError && (
            <button
              className="route-selection-back"
              onClick={returnToRouteSelection}
            >
              ルート選択へ戻る
            </button>
          )}
        </div>
      </div>
    );
  }

  const routeDistanceM = totalDistance(route);
  const isGoalReached = isGoalDistance(hud.distanceM, routeDistanceM);
  const serialTrouble =
    sensorMode === "serial" ? SERIAL_TROUBLES[serialStatus] : undefined;
  const displaySpeedKmh = isGoalReached ? 0 : hud.speedKmh;

  return (
    <div className="app" key="route-running">
      {API_KEY ? (
        <>
          <div
            key={selectedRouteId}
            ref={setSvContainer}
            className="streetview"
          />
          <div
            className={`streetview-mask is-${screenMask}`}
            aria-hidden="true"
          />
        </>
      ) : (
        <div className="placeholder">
          <h2>Street View 未接続</h2>
          <p>
            <code>.env.local</code> に <code>VITE_GOOGLE_MAPS_API_KEY</code>{" "}
            を設定すると表示されます。
            <br />
            キーボード走行とHUDはAPIキーなしで動作確認できます。
          </p>
        </div>
      )}

      <div className="hud">
        <div className="hud-row hud-location">{currentArea}</div>
        <div className="hud-row hud-speed">
          {displaySpeedKmh.toFixed(1)} <span>km/h</span>
        </div>
        <div className="hud-row">
          距離 {(hud.distanceM / 1000).toFixed(2)} km /{" "}
          {(routeDistanceM / 1000).toFixed(2)} km
        </div>
        {nextWaypoint && (
          <div className="hud-row hud-next-waypoint">
            {nextWaypoint.label}まであと{" "}
            {Math.max(0, (nextWaypoint.distanceM - hud.distanceM) / 1000).toFixed(
              2
            )}
            km
          </div>
        )}
        {isGoalReached && (
          <div className="hud-row hud-goal">ゴール到着</div>
        )}
        <div className="hud-row">
          標高 {hud.elevation.toFixed(1)} m ｜ 勾配 {hud.grade.toFixed(1)} %
        </div>
        <div className="hud-row">
          RPM {hud.rpm.toFixed(0)} ｜ {routeType}
        </div>
        <div className="hud-row hud-sub">
          SV移動 {hud.panoCount}回（
          {svUsesChain ? "パノラマ列再生" : "リンク追従"}・追加課金なし） ｜{" "}
          {sensorMode === "keyboard"
            ? "キーボード"
            : sensorMode === "virtual"
              ? `仮想ESP32 ${virtualConnected ? "接続中" : "通信途絶"}`
              : `ESP32 ${SERIAL_STATUS_LABELS[serialStatus]}`}
        </div>
        {mapsError && <div className="hud-row hud-error">{mapsError}</div>}
        {API_KEY && !mapsReady && !mapsError && (
          <div className="hud-row hud-sub">Street View 読み込み中…</div>
        )}
      </div>

      <div className="arrival-guide-column">
        {arrivalGuide && (
          <ArrivalGuide
            key={arrivalGuide.id}
            guide={arrivalGuide}
            panoCount={hud.panoCount}
            onClosed={removeClosedGuide}
          />
        )}
      </div>

      {waypointArrival && (
        <div
          className="waypoint-arrival-banner"
          role="status"
          aria-live="polite"
        >
          <span>WAYPOINT</span>
          <strong>{waypointArrival.label} 到着</strong>
        </div>
      )}

      {isGoalReached && (
        <div className="goal-banner" role="status" aria-live="polite">
          <span>FINISH</span>
          <strong>ゴール！</strong>
          <small>{route.name}を完走しました</small>
          <div>
            <button onClick={returnToRouteSelection}>ルート選択へ戻る</button>
            <button
              className="secondary-button"
              onClick={() => setResetConfirmationOpen(true)}
            >
              もう一度走る
            </button>
          </div>
        </div>
      )}

      {(serialTrouble || serialError) && (
        <div className="serial-trouble-panel" role="alert">
          <strong>{serialTrouble?.title ?? "ESP32に接続できません"}</strong>
          <p>{serialError ?? serialTrouble?.advice}</p>
          <div>
            <button disabled={serialConnecting} onClick={connectSerial}>
              {serialConnecting ? "接続中…" : "再接続"}
            </button>
            <button
              className="secondary-button"
              onClick={
                sensorMode === "serial"
                  ? useKeyboardSensor
                  : () => setSerialError(null)
              }
            >
              {sensorMode === "serial" ? "キーボードで続ける" : "閉じる"}
            </button>
          </div>
        </div>
      )}

      {/* 左下に仮想ESP32とミニマップを縦に並べる。右側は到着時の解説に使う */}
      <div className="left-bottom-column">
        {sensorMode === "virtual" && (
          <div className="virtual-esp32-panel">
            <div>
              <strong>仮想ESP32</strong>
              <span>目標 {virtualTargetRpm.toFixed(0)} RPM</span>
            </div>
            <div className="virtual-esp32-actions">
              <button onClick={() => adjustVirtualRpm(-10)}>-10</button>
              <button onClick={() => adjustVirtualRpm(10)}>+10</button>
              <button onClick={stopVirtualPedaling}>停止</button>
              <button
                className={virtualConnected ? "danger-button" : ""}
                onClick={toggleVirtualConnection}
              >
                {virtualConnected ? "通信途絶" : "再接続"}
              </button>
            </div>
          </div>
        )}
        <MiniRouteMap
          route={route}
          currentDistanceM={hud.distanceM}
          startLabel={routeStartLabel}
          goalLabel={routeGoalLabel}
          waypoints={routeWaypoints}
        />
      </div>

      <div className="controls">
        <span>↑/↓: 速度 ｜ Space: 停止</span>
        {activeTrial ? (
          <button className="motion-trial-running" onClick={finishTrial}>
            「{motionModeLabel(activeTrial.mode)}」計測中{" "}
            {formatDuration(trialSeconds)}
            {trialSeconds >= TRIAL_TARGET_SECONDS && "（目標達成）"} ｜ 終了
          </button>
        ) : (
          <>
            <label className="motion-mode-select">
              移動:
              <select
                value={motionMode}
                title={
                  MOTION_MODES.find(({ mode }) => mode === motionMode)
                    ?.description
                }
                onChange={(event) => {
                  changeMotionMode(event.target.value as StreetViewMotionMode);
                  // 続けて↑/↓を押したとき、速度ではなく方式が変わるのを防ぐ
                  event.target.blur();
                }}
              >
                {MOTION_MODES.map(({ mode, label }) => (
                  <option key={mode} value={mode}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="secondary-button"
              disabled={!mapsReady}
              onClick={() => setTrialStartOpen(true)}
            >
              酔いの比較
            </button>
          </>
        )}
        <button
          className="danger-button"
          onClick={() => setResetConfirmationOpen(true)}
        >
          リセット
        </button>
        {sensorMode !== "keyboard" && (
          <button className="secondary-button" onClick={useKeyboardSensor}>
            キーボード
          </button>
        )}
        {sensorMode !== "virtual" && (
          <button onClick={useVirtualEsp32}>テスト</button>
        )}
        {SerialSensor.isSupported() && sensorMode !== "serial" && (
          <button disabled={serialConnecting} onClick={connectSerial}>
            {serialConnecting ? "接続中…" : "スタート"}
          </button>
        )}
        <button className="secondary-button" onClick={returnToRouteSelection}>
          ルート変更
        </button>
      </div>

      <div className="route-name">{route.name}</div>

      {trialStartOpen && (
        <MotionTrialStartDialog
          trials={motionTrials}
          usesChain={svUsesChain}
          onStart={startTrial}
          onDelete={deleteTrial}
          onClose={() => setTrialStartOpen(false)}
        />
      )}
      {activeTrial && trialResult && (
        <MotionTrialResultDialog
          mode={activeTrial.mode}
          measurement={trialResult}
          onSave={saveTrial}
          onResume={resumeTrial}
          onDiscard={clearTrial}
        />
      )}

      {resetConfirmationOpen && (
        <div
          className="reset-dialog-backdrop"
          role="presentation"
          onClick={() => setResetConfirmationOpen(false)}
        >
          <div
            className="reset-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="reset-dialog-title">走行をリセットしますか？</h2>
            <p>
              現在位置をルートの最初に戻し、保存済みの走行進捗を削除します。
            </p>
            <div className="reset-dialog-actions">
              <button
                className="secondary-button"
                onClick={() => setResetConfirmationOpen(false)}
              >
                キャンセル
              </button>
              <button className="danger-button" onClick={confirmReset}>
                リセットする
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MiniRouteMap({
  route,
  currentDistanceM,
  startLabel,
  goalLabel,
  waypoints,
}: {
  route: Route;
  currentDistanceM: number;
  startLabel?: string;
  goalLabel?: string;
  waypoints: RouteMapMarker[];
}) {
  const projection = useMemo(
    () =>
      projectRouteForMiniMap(
        route,
        waypoints,
        startLabel,
        goalLabel
      ),
    [goalLabel, route, startLabel, waypoints]
  );
  // 線は固定なので、走行中は現在地だけを計算する
  const current = projection.project(
    getPointAtDistance(route, currentDistanceM)
  );

  return (
    <aside className="mini-route-map" aria-label="現在位置ミニマップ">
      <div className="mini-route-map-header">
        <span>ルート位置</span>
        <strong>{(currentDistanceM / 1000).toFixed(2)} km</strong>
      </div>
      <svg
        viewBox={`0 0 ${MINI_MAP_WIDTH} ${MINI_MAP_HEIGHT}`}
        role="img"
        aria-label={`${route.name}の現在位置`}
      >
        <rect
          x="0"
          y="0"
          width={MINI_MAP_WIDTH}
          height={MINI_MAP_HEIGHT}
          rx="12"
        />
        <polyline points={projection.polyline} />
        {projection.waypoints.map((waypoint, index) => (
          <circle
            className="mini-route-map-waypoint"
            cx={waypoint.x}
            cy={waypoint.y}
            r="4"
            key={`${waypoint.x}-${waypoint.y}-${index}`}
          />
        ))}
        <circle
          className="mini-route-map-start"
          cx={projection.start.x}
          cy={projection.start.y}
          r="3"
        />
        <circle
          className="mini-route-map-goal"
          cx={projection.goal.x}
          cy={projection.goal.y}
          r="3"
        />
        <circle
          className="mini-route-map-current"
          cx={current.x}
          cy={current.y}
          r="5"
        />
        {projection.labels.map((label, index) => (
          <text
            className="mini-route-map-label"
            x={label.x}
            y={label.y}
            dx="6"
            dy="-5"
            key={`${label.text}-${index}`}
          >
            {label.text}
          </text>
        ))}
      </svg>
    </aside>
  );
}

function projectRouteForMiniMap(
  route: Route,
  waypoints: RouteMapMarker[],
  startLabel?: string,
  goalLabel?: string
): {
  polyline: string;
  start: { x: number; y: number };
  goal: { x: number; y: number };
  project: (point: { lat: number; lng: number }) => { x: number; y: number };
  waypoints: Array<{ x: number; y: number }>;
  labels: Array<{ x: number; y: number; text: string }>;
} {
  const points = route.points.length > 0 ? route.points : [{ lat: 0, lng: 0 }];
  const centerLatitude =
    points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const longitudeScale = Math.cos((centerLatitude * Math.PI) / 180);
  const rawPoints = points.map((point) => ({
    x: point.lng * longitudeScale,
    y: -point.lat,
  }));
  const minX = Math.min(...rawPoints.map((point) => point.x));
  const maxX = Math.max(...rawPoints.map((point) => point.x));
  const minY = Math.min(...rawPoints.map((point) => point.y));
  const maxY = Math.max(...rawPoints.map((point) => point.y));
  const spanX = Math.max(maxX - minX, 0.000001);
  const spanY = Math.max(maxY - minY, 0.000001);
  const drawableWidth = MINI_MAP_WIDTH - MINI_MAP_PADDING * 2;
  const drawableHeight = MINI_MAP_HEIGHT - MINI_MAP_PADDING * 2;
  const scale = Math.min(drawableWidth / spanX, drawableHeight / spanY);
  const offsetX = (MINI_MAP_WIDTH - spanX * scale) / 2;
  const offsetY = (MINI_MAP_HEIGHT - spanY * scale) / 2;

  const project = (point: { lat: number; lng: number }) => ({
    x: (point.lng * longitudeScale - minX) * scale + offsetX,
    y: (-point.lat - minY) * scale + offsetY,
  });

  const projectedPoints = points.map(project);
  const start = projectedPoints[0];
  const goal = projectedPoints[projectedPoints.length - 1];
  const projectedWaypoints = waypoints.map((waypoint) => ({
    ...project(waypoint),
    label: waypoint.label,
  }));
  const labels = [
    startLabel ? { ...start, text: startLabel } : null,
    ...projectedWaypoints.map((waypoint) =>
      waypoint.label
        ? {
            x: waypoint.x,
            y: waypoint.y,
            text: waypoint.label,
          }
        : null
    ),
    goalLabel ? { ...goal, text: goalLabel } : null,
  ].filter((label): label is { x: number; y: number; text: string } =>
    Boolean(label)
  );

  return {
    polyline: projectedPoints
      .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
      .join(" "),
    start,
    goal,
    project,
    waypoints: projectedWaypoints,
    labels,
  };
}

function StreetViewUsageSummary({
  usage,
}: {
  usage: StreetViewMonthlyUsage;
}) {
  const remaining = STREET_VIEW_MONTHLY_FREE_CAP - usage.count;
  const usageRate = Math.min(
    100,
    (usage.count / STREET_VIEW_MONTHLY_FREE_CAP) * 100
  );
  const isExceeded = remaining < 0;

  return (
    <section
      className={`street-view-usage-summary ${isExceeded ? "is-exceeded" : ""}`}
      aria-label="今月のStreet View無料枠使用回数"
    >
      <div>
        <span className="route-option-source">今月のStreet View無料枠目安</span>
        <strong>
          {usage.count.toLocaleString()} /{" "}
          {STREET_VIEW_MONTHLY_FREE_CAP.toLocaleString()} 回
        </strong>
        <small>
          {isExceeded
            ? `目安を${Math.abs(remaining).toLocaleString()}回超過中（走行は止めません）`
            : `残り目安 ${remaining.toLocaleString()} 回`}
        </small>
      </div>
      <div
        className="street-view-usage-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={STREET_VIEW_MONTHLY_FREE_CAP}
        aria-valuenow={Math.min(usage.count, STREET_VIEW_MONTHLY_FREE_CAP)}
      >
        <span style={{ width: `${usageRate}%` }} />
      </div>
      <p>
        課金はルート表示時のパノラマ生成ごと（リンク追従による移動は無課金）。住所取得は
        {ADDRESS_UPDATE_INTERVAL_METERS}mごとに間引きます。
      </p>
    </section>
  );
}

type RouteCardProps = {
  routeId: string;
  defaultTitle: string;
  title: string;
  source: string;
  defaultDescription: string;
  description: string;
  editorValue: {
    routeId: string;
    title: string;
    description: string;
  } | null;
  onSelect: (routeId: string) => void;
  onPreview: (routeId: string) => void;
  onEditPoints: (routeId: string, title: string) => void;
  /** パノラマ列の状態表示（例: 「作成済み・要確認3」）。未作成ならundefined */
  chainStatus?: string;
  onOpenChain?: (routeId: string, title: string) => void;
  /** 作成したルートだけが持つ「経路を取得し直す」ボタン */
  refreshLabel?: string;
  refreshDisabled?: boolean;
  onRefresh?: (routeId: string) => void;
  onDelete: (routeId: string) => void;
  onStartEdit: (
    routeId: string,
    currentTitle: string,
    currentDescription: string
  ) => void;
  onChangeEdit: (editor: { title: string; description: string }) => void;
  onSaveEdit: (
    routeId: string,
    defaultTitle: string,
    defaultDescription: string
  ) => void;
  onCancelEdit: () => void;
};

function RouteCard({
  routeId,
  defaultTitle,
  title,
  source,
  defaultDescription,
  description,
  editorValue,
  onSelect,
  onPreview,
  onEditPoints,
  chainStatus,
  onOpenChain,
  refreshLabel,
  refreshDisabled,
  onRefresh,
  onDelete,
  onStartEdit,
  onChangeEdit,
  onSaveEdit,
  onCancelEdit,
}: RouteCardProps) {
  const isEditing = editorValue !== null;

  return (
    <div className="route-option route-card">
      {isEditing ? (
        <div className="route-description-editor">
          <span className="route-option-source">{source}</span>
          <label>
            ルート名
            <input
              aria-label={`${title}のルート名`}
              value={editorValue.title}
              onChange={(event) =>
                onChangeEdit({
                  title: event.target.value,
                  description: editorValue.description,
                })
              }
            />
          </label>
          <label>
            説明
            <textarea
              aria-label={`${title}の説明`}
              value={editorValue.description}
              onChange={(event) =>
                onChangeEdit({
                  title: editorValue.title,
                  description: event.target.value,
                })
              }
              rows={4}
            />
          </label>
          <div className="route-description-editor-actions">
            <button
              type="button"
              onClick={() =>
                onSaveEdit(routeId, defaultTitle, defaultDescription)
              }
            >
              保存
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={onCancelEdit}
            >
              キャンセル
            </button>
          </div>
        </div>
      ) : (
        <>
          <button className="route-card-main" onClick={() => onSelect(routeId)}>
            <span className="route-option-source">{source}</span>
            <strong>{title}</strong>
            <span>{description}</span>
          </button>
          <div className="route-card-actions">
            <button
              className="preview-route-button"
              aria-label={`${title}の地図を確認`}
              onClick={() => onPreview(routeId)}
            >
              地図
            </button>
            <button
              className="point-label-route-button"
              aria-label={`${title}の地点ラベルを編集`}
              onClick={() => onEditPoints(routeId, title)}
            >
              ルート編集
            </button>
            {onOpenChain && (
              <button
                className="pano-chain-route-button"
                aria-label={`${title}のパノラマ列を確認`}
                title="走行時に表示するパノラマの並びを作成・確認します"
                onClick={() => onOpenChain(routeId, title)}
              >
                パノラマ列{chainStatus ? `（${chainStatus}）` : ""}
              </button>
            )}
            {onRefresh && (
              <button
                className="refresh-route-button"
                aria-label={`${title}の経路を取得し直す`}
                title="入力した地点から経路を取得し直し、曲がり角の形を正しくします"
                disabled={refreshDisabled}
                onClick={() => onRefresh(routeId)}
              >
                {refreshLabel}
              </button>
            )}
            <button
              className="edit-route-button"
              aria-label={`${title}を編集`}
              onClick={() => onStartEdit(routeId, title, description)}
            >
              編集
            </button>
            <button
              className="delete-route-button"
              aria-label={`${title}を削除`}
              onClick={() => onDelete(routeId)}
            >
              削除
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type PointLabelEditorDialogProps = {
  editor: PointLabelEditorState;
  onSave: (
    values: RoutePointLabelValues,
    images: PointImageDrafts
  ) => Promise<void>;
  onCancel: () => void;
};

function PointDescriptionField({
  name,
  label,
  ariaLabel,
  defaultValue,
}: {
  name: string;
  label: string;
  ariaLabel: string;
  defaultValue: string;
}) {
  const [length, setLength] = useState(defaultValue.length);
  return (
    <label>
      <span className="point-description-label">
        {label}（到着時に表示・任意）
        <small>
          {length} / {POINT_DESCRIPTION_MAX_LENGTH}文字
        </small>
      </span>
      <textarea
        name={name}
        aria-label={ariaLabel}
        defaultValue={defaultValue}
        maxLength={POINT_DESCRIPTION_MAX_LENGTH}
        rows={4}
        placeholder="例: 地名の由来や見どころ"
        onChange={(event) => setLength(event.target.value.length)}
      />
    </label>
  );
}

function PointLabelEditorDialog({
  editor,
  onSave,
  onCancel,
}: PointLabelEditorDialogProps) {
  const [images, setImages] = useState(editor.images);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const cancel = () => {
    if (!saving) onCancel();
  };

  const submitPointLabels = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const formData = new FormData(event.currentTarget);
    const values: RoutePointLabelValues = {
      startLabel: String(formData.get("startLabel") ?? ""),
      goalLabel: String(formData.get("goalLabel") ?? ""),
      waypointLabels: editor.waypointLabels.map((_, index) =>
        String(formData.get(`waypointLabel-${index}`) ?? "")
      ),
      goalDescription: String(formData.get("goalDescription") ?? ""),
      waypointDescriptions: editor.waypointLabels.map((_, index) =>
        String(formData.get(`waypointDescription-${index}`) ?? "")
      ),
    };

    setSaving(true);
    setSaveError(null);
    try {
      await onSave(values, images);
    } catch (error) {
      setSaveError((error as Error).message);
      setSaving(false);
    }
  };

  return (
    <div
      className="point-label-editor-backdrop"
      role="presentation"
      onClick={cancel}
    >
      <section
        className="point-label-editor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="point-label-editor-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="point-label-editor-header">
          <div>
            <p className="route-selection-kicker">ROUTE POINT LABELS</p>
            <h2 id="point-label-editor-title">{editor.title}</h2>
          </div>
          <button type="button" onClick={cancel}>
            閉じる
          </button>
        </div>

        <form className="point-label-editor-fields" onSubmit={submitPointLabels}>
          <label>
            出発地ラベル
            <input
              name="startLabel"
              aria-label={`${editor.title}の出発地ラベル`}
              defaultValue={editor.startLabel}
              placeholder="例: 大阪駅"
            />
          </label>
          <label>
            目的地ラベル
            <input
              name="goalLabel"
              aria-label={`${editor.title}の目的地ラベル`}
              defaultValue={editor.goalLabel}
              placeholder="例: 奈良駅"
            />
          </label>
          <PointDescriptionField
            name="goalDescription"
            label="目的地の解説"
            ariaLabel={`${editor.title}の目的地の解説`}
            defaultValue={editor.goalDescription}
          />
          <PointImageField
            label="目的地の画像"
            ariaLabel={`${editor.title}の目的地の画像`}
            draft={images.goal}
            onChange={(goal) => setImages((current) => ({ ...current, goal }))}
          />
          {editor.waypointLabels.length > 0 ? (
            editor.waypointLabels.map((label, index) => (
              <Fragment key={index}>
                <label>
                  経由地{index + 1}ラベル
                  <input
                    name={`waypointLabel-${index}`}
                    aria-label={`${editor.title}の経由地${index + 1}ラベル`}
                    defaultValue={label}
                    placeholder={`例: 経由地${index + 1}`}
                  />
                </label>
                <PointDescriptionField
                  name={`waypointDescription-${index}`}
                  label={`経由地${index + 1}の解説`}
                  ariaLabel={`${editor.title}の経由地${index + 1}の解説`}
                  defaultValue={editor.waypointDescriptions[index] ?? ""}
                />
                <PointImageField
                  label={`経由地${index + 1}の画像`}
                  ariaLabel={`${editor.title}の経由地${index + 1}の画像`}
                  draft={images.waypoints[index]}
                  onChange={(draft) =>
                    setImages((current) => ({
                      ...current,
                      waypoints: current.waypoints.map((waypoint, at) =>
                        at === index ? draft : waypoint
                      ),
                    }))
                  }
                />
              </Fragment>
            ))
          ) : (
            <p className="point-label-editor-note">
              このルートにはミニマップへ表示できる経由地座標がありません。
            </p>
          )}

          {saveError && (
            <p className="point-image-error" role="alert">
              {saveError}
            </p>
          )}
          <div className="point-label-editor-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={saving}
              onClick={cancel}
            >
              キャンセル
            </button>
            <button type="submit" disabled={saving}>
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

type RoutePreviewDialogProps = {
  route: Route | null;
  routeType: string;
  loading: boolean;
  error: string | null;
  onClose: () => void;
};

function RoutePreviewDialog({
  route,
  routeType,
  loading,
  error,
  onClose,
}: RoutePreviewDialogProps) {
  return (
    <div
      className="route-preview-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="route-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="route-preview-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="route-preview-header">
          <div>
            <p className="route-selection-kicker">ROUTE PREVIEW</p>
            <h2 id="route-preview-title">
              {route ? route.name : "ルート地図確認"}
            </h2>
            {route && (
              <small>
                {routeType} ｜ {(totalDistance(route) / 1000).toFixed(2)} km
              </small>
            )}
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={onClose}
          >
            閉じる
          </button>
        </div>

        {loading && <p className="route-preview-message">ルート読み込み中…</p>}
        {error && <p className="route-preview-error">{error}</p>}
        {route && !loading && !error && <RoutePreviewMap route={route} />}
      </section>
    </div>
  );
}

function RoutePreviewMap({ route }: { route: Route }) {
  const mapElementRef = useRef<HTMLDivElement>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!API_KEY || !mapElementRef.current) return;

    let cancelled = false;
    let polyline: google.maps.Polyline | null = null;

    loadMapsApi(API_KEY)
      .then(async (googleApi) => {
        const { Map } = (await googleApi.maps.importLibrary(
          "maps"
        )) as google.maps.MapsLibrary;

        if (cancelled || !mapElementRef.current) return;

        const path = route.points.map((point) => ({
          lat: point.lat,
          lng: point.lng,
        }));
        const map = new Map(mapElementRef.current, {
          center: path[0] ?? { lat: 34.6937, lng: 135.5023 },
          zoom: 12,
          fullscreenControl: false,
          mapTypeControl: false,
          streetViewControl: false,
        });

        polyline = new googleApi.maps.Polyline({
          path,
          geodesic: true,
          strokeColor: "#2563eb",
          strokeOpacity: 0.95,
          strokeWeight: 5,
          map,
        });

        if (path.length > 1) {
          const bounds = new googleApi.maps.LatLngBounds();
          path.forEach((point) => bounds.extend(point));
          map.fitBounds(bounds);
        }
      })
      .catch((loadError) => {
        if (!cancelled) setMapError((loadError as Error).message);
      });

    return () => {
      cancelled = true;
      polyline?.setMap(null);
    };
  }, [route]);

  if (!API_KEY) {
    return (
      <p className="route-preview-message">
        地図確認には <code>VITE_GOOGLE_MAPS_API_KEY</code> が必要です。
      </p>
    );
  }

  return (
    <>
      <div ref={mapElementRef} className="route-preview-map" />
      {mapError && <p className="route-preview-error">{mapError}</p>}
    </>
  );
}
