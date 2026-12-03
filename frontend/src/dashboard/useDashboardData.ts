import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  defaults,
  type Application,
  type Category,
  type ServiceStatus,
  type Settings,
  type UndoRecord,
} from "../lib";

const dashboardKeys = [
  "apps",
  "categories",
  "settings",
  "undo",
  "status",
] as const;
// Actions wait for the data they changed. Undo records and the status sweep
// refresh in the background: a slow or unreachable service must not hold up
// the next click.
const awaitedKeys = ["apps", "categories", "settings"] as const;
const backgroundKeys = ["undo", "status"] as const;

/** Loads everything the dashboard renders and exposes a combined refresh. */
export function useDashboardData() {
  const client = useQueryClient();
  const appsQ = useQuery({
    queryKey: ["apps"],
    queryFn: () => api<Application[]>("/apps"),
  });
  const catsQ = useQuery({
    queryKey: ["categories"],
    queryFn: () => api<Category[]>("/categories"),
  });
  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: () => api<Settings>("/settings"),
  });
  const undoQ = useQuery({
    queryKey: ["undo"],
    queryFn: () =>
      api<UndoRecord[]>("/undo", "GET", undefined, { background: true }),
    refetchInterval: 30000,
  });
  // The server only contacts services while status checks are enabled.
  const statusQ = useQuery({
    queryKey: ["status"],
    queryFn: () =>
      api<ServiceStatus>("/status", "GET", undefined, { background: true }),
    enabled: settingsQ.data?.status_checks === true,
    refetchInterval: 60000,
  });
  const apps = [...(appsQ.data ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  const categories = [...(catsQ.data ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  const refresh = async () => {
    for (const key of backgroundKeys)
      void client.invalidateQueries({ queryKey: [key] });
    await Promise.all(
      awaitedKeys.map((key) => client.invalidateQueries({ queryKey: [key] })),
    );
  };
  const undoRecords = Array.isArray(undoQ.data) ? undoQ.data : [];
  return {
    apps,
    categories,
    settings: settingsQ.data ?? defaults,
    /** Whether `settings` holds the saved settings rather than defaults. */
    settingsLoaded: settingsQ.data !== undefined,
    settingsError: settingsQ.error,
    retrySettings: () => void settingsQ.refetch(),
    statuses:
      settingsQ.data?.status_checks && statusQ.data?.enabled
        ? statusQ.data.statuses
        : undefined,
    undoRecords,
    latestUndo: undoRecords[0],
    /** When the undo list last settled, successfully or not. */
    undoSettledAt: undoQ.isFetching
      ? 0
      : Math.max(undoQ.dataUpdatedAt, undoQ.errorUpdatedAt),
    /** Changes whenever new application or category data arrives. */
    dataVersion: appsQ.dataUpdatedAt + ":" + catsQ.dataUpdatedAt,
    loading: appsQ.isPending || catsQ.isPending || settingsQ.isPending,
    error: appsQ.error ?? catsQ.error ?? settingsQ.error,
    refresh,
    refreshUndo: () => client.invalidateQueries({ queryKey: ["undo"] }),
  };
}

/** Removes cached dashboard data, e.g. after the session ends. */
export function clearDashboardData(client: ReturnType<typeof useQueryClient>) {
  for (const key of dashboardKeys) client.removeQueries({ queryKey: [key] });
}
