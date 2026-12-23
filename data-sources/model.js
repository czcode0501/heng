export const IBKR_AUTO_SYNC_STORAGE_KEY = "quant-desk-ibkr-auto-sync-v1";
export const IBKR_SNAPSHOT_SESSION_KEY = "quant-desk-ibkr-snapshot-session-v1";

export function brokerConnectionErrorMessage(status, payload = {}) {
  if (Number(status) === 404) {
    return "本机数据 API 版本过旧，请关闭旧服务后重新运行 npm run dev:api";
  }
  return payload?.error?.message || "券商持仓读取失败，请检查本机客户端。";
}

export function dataSourceNetworkFailure(error) {
  const detail = String(error?.message || "").trim();
  const offline = error instanceof TypeError || /failed to fetch|networkerror|network request failed/i.test(detail);
  if (offline) {
    return {
      sourceId: "service",
      state: "api_offline",
      readyForActivation: false,
      checkedAt: new Date().toISOString(),
      message: "本地数据服务未连接。请关掉衡策，再双击桌面图标重新打开。",
    };
  }
  return {
    sourceId: "service",
    state: "degraded",
    readyForActivation: false,
    checkedAt: new Date().toISOString(),
    message: detail || "数据服务暂时降级；保留最后有效数据并等待自动恢复。",
  };
}

export function loadIbkrAutoSyncConfig(storage) {
  try {
    const value = JSON.parse(storage?.getItem(IBKR_AUTO_SYNC_STORAGE_KEY) || "null");
    const port = Number(value?.port);
    const clientId = Number(value?.clientId);
    if (value?.host !== "127.0.0.1" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (!Number.isInteger(clientId) || clientId < 0 || clientId > 999999) return null;
    return { host: "127.0.0.1", port, clientId };
  } catch {
    return null;
  }
}

export function saveIbkrAutoSyncConfig(storage, config = {}) {
  const safe = {
    host: "127.0.0.1",
    port: Number(config.port),
    clientId: Number(config.clientId),
  };
  if (!Number.isInteger(safe.port) || safe.port < 1 || safe.port > 65535) return;
  if (!Number.isInteger(safe.clientId) || safe.clientId < 0 || safe.clientId > 999999) return;
  storage?.setItem(IBKR_AUTO_SYNC_STORAGE_KEY, JSON.stringify(safe));
}

export function loadIbkrSnapshotCache(storage) {
  try {
    const snapshot = JSON.parse(storage?.getItem(IBKR_SNAPSHOT_SESSION_KEY) || "null");
    if (snapshot?.sourceId !== "ibkr" || !snapshot.account || !Array.isArray(snapshot.positions) || !snapshot.meta) return null;
    return {
      ...snapshot,
      state: "stale",
      meta: { ...snapshot.meta, snapshotState: "cached" },
    };
  } catch {
    return null;
  }
}

export function saveIbkrSnapshotCache(storage, snapshot) {
  if (snapshot?.sourceId !== "ibkr" || !snapshot.account || !Array.isArray(snapshot.positions) || !snapshot.meta) return false;
  try {
    storage?.setItem(IBKR_SNAPSHOT_SESSION_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}
