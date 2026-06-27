import { STORAGE_KEY } from './signal.js';

export function createFreshState() {
  return {
    runId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    isRunning: false,
    isFinalizing: false,
    targetCount: 0,
    totalCount: 0,
    actualLimit: 0,
    exportedCount: 0,
    cursor: 0,
    visitedKeys: [],
    failedItems: [],
    errorLog: [],
    chunks: [],
    createdAt: Date.now(),
    startTabId: null,
  };
}

export function clampTarget(targetCount, totalCount) {
  const requested = Number(targetCount || 0);
  const total = Number(totalCount || 0);

  if (!Number.isFinite(requested) || requested <= 0) {
    return total > 0 ? total : 0;
  }

  if (!Number.isFinite(total) || total <= 0) {
    return requested;
  }

  return Math.min(requested, total);
}

export function toStoragePayload(state) {
  return { [STORAGE_KEY]: state };
}
