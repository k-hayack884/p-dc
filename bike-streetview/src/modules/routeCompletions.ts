const STORAGE_KEY = "bike-streetview:route-completions";

export type RouteCompletion = {
  routeId: string;
  completedAt: string;
  distanceM: number;
};

function isCompletion(value: unknown): value is RouteCompletion {
  if (!value || typeof value !== "object") return false;
  const completion = value as Partial<RouteCompletion>;
  return (
    typeof completion.routeId === "string" &&
    typeof completion.completedAt === "string" &&
    typeof completion.distanceM === "number"
  );
}

export function loadRouteCompletions(): RouteCompletion[] {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]"
    ) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isCompletion) : [];
  } catch {
    return [];
  }
}

export function recordRouteCompletion(
  routeId: string,
  distanceM: number,
  completedAt = new Date()
): void {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      ...loadRouteCompletions(),
      {
        routeId,
        completedAt: completedAt.toISOString(),
        distanceM: Math.round(distanceM),
      },
    ])
  );
}

export function countRouteCompletions(routeId: string): number {
  return loadRouteCompletions().filter((entry) => entry.routeId === routeId)
    .length;
}
