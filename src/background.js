import { createFreshState, clampTarget, toStoragePayload } from './lib/state.js';
import { SIGNALS, STORAGE_KEY } from './lib/signal.js';

const FLUSH_EVERY = 25;
let state = createFreshState();
const DEBUG = true;
const CONTENT_SEND_TIMEOUT_MS = 6000;

function getStateSnapshot() {
  return {
    runId: state.runId,
    isRunning: state.isRunning,
    targetCount: state.targetCount,
    totalCount: state.totalCount,
    actualLimit: state.actualLimit,
    exportedCount: state.exportedCount,
    cursor: state.cursor,
    failedItems: state.failedItems,
    visitedCount: state.visitedKeys.length,
  };
}

async function loadState() {
  const data = await chrome.storage.local.get([STORAGE_KEY]);
  const saved = data?.[STORAGE_KEY];

  if (saved && saved.runId) {
    state = { ...createFreshState(), ...saved };
  }
}

async function persistState() {
  await chrome.storage.local.set(toStoragePayload(state));
}

function finalizeExport(reason = 'done') {
  if (state.isFinalizing) {
    return;
  }

  state.isFinalizing = true;
  state.isRunning = false;

  const output = state.chunks.length > 0
    ? state.chunks.join('')
    : '# 空导出\n\n未抓取到可导出的正文内容';

  const dataUrl = `data:text/markdown;charset=utf-8,${encodeURIComponent(output)}`;

  console.log('[bg] finalizeExport', {
    reason,
    runId: state.runId,
    exportedCount: state.exportedCount,
    cursor: state.cursor,
    chunksCount: state.chunks.length,
    isFinalizing: state.isFinalizing,
  });

  const payload = {
    type: SIGNALS.DOWNLOAD_READY,
    filename: 'all-notes.md',
    count: state.exportedCount,
    failedCount: state.failedItems.length,
    finalizeReason: reason,
  };

  const onDownloadError = (downloadError) => {
    const err = String(downloadError || 'download_failed');
    state.isFinalizing = false;
    console.error('[bg] download failed', err, 'reason', reason, 'runId', state.runId);
    chrome.runtime.sendMessage({
      type: SIGNALS.DOWNLOAD_ERROR,
      reason: err,
      filename: 'all-notes.md',
      count: state.exportedCount,
      failedCount: state.failedItems.length,
      finalizeReason: reason,
    });
    persistState();
  };

  const onDownloadStarted = (downloadId) => {
    if (!downloadId) {
      onDownloadError('download_no_id');
      return;
    }

    console.log('[bg] download started', { downloadId, reason, runId: state.runId });
    chrome.runtime.sendMessage({
      ...payload,
      downloadId,
    });
  };

  try {
    const result = chrome.downloads.download(
      {
        url: dataUrl,
        filename: 'all-notes.md',
        saveAs: false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          onDownloadError(chrome.runtime.lastError.message || 'download_failed');
          return;
        }
        onDownloadStarted(downloadId);
      }
    );

    if (typeof result?.then === 'function') {
      result
        .then((downloadId) => onDownloadStarted(downloadId))
        .catch((error) => onDownloadError(error?.message || String(error)));
    }
  } catch (error) {
    onDownloadError(error?.message || String(error));
  }

  persistState();
}

function sendToTab(tabId, message, frameId) {
  return new Promise((resolve) => {
    const options = {};
    if (frameId !== undefined) {
      options.frameId = frameId;
    }

    chrome.tabs.sendMessage(tabId, message, options, (response) => {
      if (chrome.runtime.lastError) {
        const reason = String(chrome.runtime.lastError.message || '');
        resolve({ ok: false, reason });
      } else {
        resolve({ ok: true, response });
      }
    });
  });
}

async function sendToFrames(tabId, message) {
  const fallbackFrames = [];

  if (chrome.webNavigation?.getAllFrames) {
    try {
      const frames = await chrome.webNavigation.getAllFrames({ tabId });
      for (const frame of frames || []) {
        if (typeof frame?.frameId === 'number' && frame.frameId !== 0) {
          fallbackFrames.push(frame.frameId);
        }
      }
    } catch (error) {
      console.warn('[bg] getAllFrames failed', error?.message || String(error));
    }
  }

  for (const frameId of fallbackFrames) {
    const response = await sendToTab(tabId, message, frameId);
    if (response.ok && response.response?.ok !== false) {
      return { ...response, frameId };
    }
  }

  return { ok: false, reason: 'NO_OTHER_FRAME_ACCEPTED' };
}

async function ensureContentScriptInjected(tabId) {
  if (!chrome.scripting?.executeScript) {
    return { ok: false, reason: 'MISSING_SCRIPTING_PERMISSION' };
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['src/content.js'],
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: `INJECT_ERROR: ${error?.message || String(error)}` };
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await persistState();
});

chrome.runtime.onStartup.addListener(() => {
  loadState();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  if (DEBUG) {
    console.log('[bg] msg', {
      type: message.type,
      runId: message.runId,
      fromTab: sender.tab?.id,
      isRunning: state.isRunning,
    });
  }

  const done = (payload) => {
    sendResponse(payload);
  };

  if (message.type === SIGNALS.STATUS) {
    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  if (message.type === SIGNALS.START) {
    const requestedTabId = Number(message.tabId || 0);
    const tabId = Number.isFinite(requestedTabId) && requestedTabId > 0 ? requestedTabId : (sender.tab?.id || null);
    state = {
      ...createFreshState(),
      isRunning: true,
      targetCount: Number(message.targetCount || 0),
      startTabId: tabId,
      totalCount: Number(message.totalCount || 0),
    };
    state.actualLimit = clampTarget(state.targetCount, state.totalCount);
    persistState();

    ;(async () => {
      let result = { ok: false, reason: 'NO_TARGET_TAB' };
      const payload = {
        type: SIGNALS.START,
        runId: state.runId,
        targetCount: state.targetCount,
        totalCount: state.totalCount,
      };
  const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'SEND_TIMEOUT' }), ms));

      const checkTabAndSend = async (tid) => {
        if (!tid) {
          return { ok: false, reason: 'NO_TARGET_TAB' };
        }

        const currentTab = await chrome.tabs.get(tid);
        if (!currentTab?.url || !currentTab.url.startsWith('https://app.yinxiang.com/')) {
          return {
            ok: false,
            reason: `TAB_URL_NOT_MATCH: ${currentTab?.url || 'unknown'}`,
          };
        }

        let response = await Promise.race([sendToTab(tid, payload, 0), timeout(CONTENT_SEND_TIMEOUT_MS)]);

        const startRejected = response.ok && response.response && response.response.ok === false;
        const startConnectionMissing = !response.ok && String(response.reason || '').includes('Could not establish connection');

        if (!response.ok || startRejected) {
          if (startConnectionMissing) {
            const injected = await ensureContentScriptInjected(tid);
            if (!injected.ok) {
              response = injected;
            } else {
              response = await Promise.race([sendToTab(tid, payload, 0), timeout(CONTENT_SEND_TIMEOUT_MS)]);
            }
          }

          if ((!response.ok || startRejected) && chrome.webNavigation?.getAllFrames) {
            const frameFallback = await sendToFrames(tid, payload);
            if (frameFallback.ok) {
              response = frameFallback;
            } else if (!response.ok) {
              response = frameFallback;
            }
          }
        }

        if (!response.ok && DEBUG) {
          console.warn('[bg] send start to content failed', response.reason);
        }
        if (response.ok && DEBUG) {
          console.log('[bg] start sent to tab', tid, 'runId', state.runId, 'contentResp', response.response);
        }
        return response;
      };

      try {
        if (state.startTabId) {
          result = await checkTabAndSend(state.startTabId);
        } else {
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
          const active = tabs?.[0];
          if (active?.id) {
            state.startTabId = active.id;
            persistState();
            result = await checkTabAndSend(active.id);
          }
        }
      } catch (error) {
        result = {
          ok: false,
          reason: `START_EXCEPTION: ${error?.message || String(error)}`,
        };
      }

      done({
        ok: result.ok,
        state: getStateSnapshot(),
        runId: state.runId,
        reason: result.reason,
      });
    })();

    return true;
  }

  if (message.type === SIGNALS.STOP) {
    state.isRunning = false;
    persistState();

    if (state.startTabId) {
      chrome.tabs.sendMessage(state.startTabId, {
        type: SIGNALS.STOP,
      }, { frameId: 0 }, () => {
        if (chrome.runtime.lastError) {
          console.warn('[bg] send stop to content failed', chrome.runtime.lastError.message);
        }
      });
    }

    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  if (message.type === SIGNALS.START_ACK) {
    const requested = Number(message.targetCount || 0);
    const totalCount = Number(message.totalCount || 0);
    const safeRun = message.runId && message.runId === state.runId;

    if (safeRun) {
      state.targetCount = requested;
      state.totalCount = totalCount;
      state.actualLimit = clampTarget(requested, totalCount);
      persistState();
    }

    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  if (message.type === SIGNALS.NOTE_CHUNK) {
    if (!state.isRunning || message.runId !== state.runId) {
      done({ ok: false, reason: 'invalid-run' });
      return true;
    }

    const key = message.noteKey || `fallback-${state.exportedCount}`;
    if (!state.visitedKeys.includes(key)) {
      state.visitedKeys.push(key);
    }

    const title = (message.title || 'untitled').replace(/\n/g, ' ').trim();
    const bodyText = String(message.bodyText || '');
    const noteDate = String(message.noteDate || '').trim();
    const dateLine = noteDate ? `> 日期：${noteDate}\n\n` : '';

    state.chunks.push(`# ${title}\n\n${dateLine}${bodyText}\n\n---\n\n`);
    state.exportedCount += 1;
    state.cursor += 1;
    persistState();

    if (state.cursor >= state.actualLimit && state.actualLimit > 0) {
      finalizeExport('chunk-limit');
    }

    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  if (message.type === SIGNALS.ERROR) {
    if (!state.isRunning || message.runId !== state.runId) {
      done({ ok: false, reason: 'invalid-run' });
      return true;
    }

    const payload = {
      noteKey: message.noteKey || 'unknown',
      reason: message.reason || 'UNKNOWN',
      title: message.title || 'untitled',
      time: Date.now(),
    };

    state.failedItems.push(payload);
    state.errorLog.push(`${payload.noteKey}::${payload.reason}`);
    persistState();
    done({ ok: true });
    return true;
  }

  if (message.type === SIGNALS.DONE) {
    if (message.runId && message.runId !== state.runId) {
      console.warn('[bg] ignore DONE: invalid run', {
        expectedRunId: state.runId,
        incomingRunId: message.runId,
        isRunning: state.isRunning,
      });
      done({ ok: false, reason: 'invalid-run' });
      return true;
    }

    finalizeExport('done');
    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  if (message.type === SIGNALS.STOPPED) {
    if (message.runId && message.runId !== state.runId) {
      console.warn('[bg] ignore STOPPED: invalid run', {
        expectedRunId: state.runId,
        incomingRunId: message.runId,
      });
      done({ ok: false, reason: 'invalid-run' });
      return true;
    }

    state.isRunning = false;
    state.isFinalizing = false;
    persistState();
    chrome.runtime.sendMessage({
      type: SIGNALS.STOPPED,
      reason: message.reason || 'unknown',
      state: getStateSnapshot(),
    });
    done({ ok: true, state: getStateSnapshot() });
    return true;
  }

  return false;
});
