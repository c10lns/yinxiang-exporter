const SIGNALS = {
  START: 'START_EXPORT',
  STOP: 'STOP_EXPORT',
  NOTE_CHUNK: 'NOTE_CHUNK',
  DONE: 'EXPORT_DONE',
  ERROR: 'EXPORT_ERROR',
  START_ACK: 'START_ACK',
  STOPPED: 'STOPPED',
};

const SELECTORS = {
  listWindow: '.NotesView-ScrollWindow',
  noteRow: '.focus-NotesView-Note',
  noteTitle: '.focus-NotesView-Note-noteTitle.qa-title',
  noteDate: '.focus-NotesView-Note-date.qa-date',
  notesCount: 'div.qa-notesCount',
  editorFrame: '#mceu_1 iframe',
  editorBody: 'body#tinymce',
};

function parseTotalCountFromDomText(text) {
  if (!text) {
    return 0;
  }
  const cleaned = String(text).replace(/,/g, '').trim();
  const match = cleaned.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function noteKeyFromTitle(title) {
  const safeTitle = String(title || 'untitled').replace(/\s+/g, ' ').trim();
  return safeTitle || 'untitled';
}

function extractNoteRowId(row) {
  if (!row) {
    return '';
  }

  const directAttrs = [
    'data-note-id',
    'data-noteId',
    'data-noteid',
    'data-guid',
    'data-qid',
    'data-id',
    'id',
  ];

  for (const attr of directAttrs) {
    const raw = row.getAttribute(attr);
    if (raw && raw.trim()) {
      return raw.trim();
    }
  }

  const data = row.dataset || {};
  const datasetKeys = ['noteId', 'noteid', 'note', 'id', 'guid', 'qid'];
  for (const key of datasetKeys) {
    if (data[key] && String(data[key]).trim()) {
      return String(data[key]).trim();
    }
  }

  const link = row.querySelector('a[href]');
  if (link?.href) {
    const match = String(link.href).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }
  }

  return '';
}

function noteFingerprint(row, title) {
  const titleNodeText = String(title || '').replace(/\s+/g, ' ').trim();
  const extra = row.textContent || '';
  const raw = `${titleNodeText} ${extra}`.replace(/\s+/g, ' ').trim();
  return raw.substring(0, 120);
}

function makeNoteKey(row) {
  const title = noteKeyFromTitle(getTitle(row).trim());
  const stableId = extractNoteRowId(row);
  if (stableId) {
    return `id:${stableId}`;
  }

  const fp = noteFingerprint(row, title);
  if (fp) {
    return `fp:${fp}`;
  }

  return `title:${title}`;
}

function normalizePlainText(input = '') {
  const cleaned = String(input)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  return cleaned
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

const SCROLL_RATIO = 0.85;
const SCROLL_WAIT_MS = 280;
const STALL_LIMIT = 30;
const WAIT_TEXT_TIMEOUT_MS = 12000;
const SCROLL_RETRY_LIMIT = 3;
const LOADING_KEYWORDS = ['正在载入', '加载中', 'loading', 'load more', 'load'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let runState = {
  isRunning: false,
  runId: null,
  targetCount: 0,
  actualLimit: 0,
  totalCount: 0,
  visited: new Set(),
  progress: 0,
  cursor: 0,
};

console.log('[yinxiang-export][content] loaded', location.href);

function setRunning(nextRunId, targetCount, totalCount) {
  console.log('[yinxiang-export][content] setRunning', { runId: nextRunId, targetCount, totalCount });
  runState = {
    isRunning: true,
    runId: nextRunId,
    targetCount,
    totalCount,
    actualLimit: targetCount > 0 ? targetCount : totalCount,
    visited: new Set(),
    progress: 0,
    cursor: 0,
  };

  if (runState.actualLimit <= 0) {
    runState.actualLimit = Number.MAX_SAFE_INTEGER;
  }
}

function stopRun(reason = 'manual') {
  if (runState.isRunning) {
    chrome.runtime.sendMessage({
      type: SIGNALS.STOPPED,
      runId: runState.runId,
      reason,
    });
  }

  runState.isRunning = false;
}

function getWindowNode() {
  return document.querySelector(SELECTORS.listWindow);
}

function getCountNode() {
  return document.querySelector(SELECTORS.notesCount);
}

function getRows() {
  return Array.from(document.querySelectorAll(SELECTORS.noteRow));
}

function getTitle(row) {
  const titleNode = row.querySelector(SELECTORS.noteTitle);
  return titleNode ? titleNode.textContent || '' : '';
}

function getNoteDate(row) {
  const dateNode = row.querySelector(SELECTORS.noteDate);
  if (!dateNode) {
    return '';
  }

  const dateText = String(dateNode.textContent || '').replace(/\s+/g, ' ').trim();
  return dateText;
}

function isLoadingNoteTitle(title = '') {
  const raw = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return LOADING_KEYWORDS.some((keyword) => raw.includes(keyword));
}

function isCollectibleRow(row) {
  const title = getTitle(row).trim();
  if (!title || isLoadingNoteTitle(title)) {
    return false;
  }
  return true;
}

function sendToBackground(type, payload) {
  chrome.runtime.sendMessage({
    type,
    runId: runState.runId,
    ...payload,
  }, (response) => {
    if (chrome.runtime.lastError) {
      console.warn('[yinxiang-export][content] sendToBackground failed', {
        type,
        runId: runState.runId,
        reason: chrome.runtime.lastError.message,
        payloadType: payload?.type || type,
      });
      return;
    }

    if (response && response.ok === false) {
      console.warn('[yinxiang-export][content] sendToBackground rejected', {
        type,
        runId: runState.runId,
        reason: response.reason || response.error || 'unknown',
      });
    }
  });
}

function getEditorText() {
  const iframe = document.querySelector(SELECTORS.editorFrame);
  const body = iframe?.contentDocument?.querySelector(SELECTORS.editorBody);
  return body ? body.textContent || '' : '';
}

async function waitForText() {
  const deadline = Date.now() + WAIT_TEXT_TIMEOUT_MS;
  let stableCount = 0;
  let last = null;

  while (Date.now() < deadline && runState.isRunning) {
    const normalized = normalizePlainText(getEditorText());
    if (normalized === last && normalized.length > 0) {
      stableCount += 1;
      if (stableCount >= 2) {
        return normalized;
      }
    } else {
      stableCount = 0;
      last = normalized;
    }

    await sleep(250);
  }

  return normalizePlainText(getEditorText());
}

async function clickAndExtract(row) {
  const title = getTitle(row).trim() || 'untitled';
  const noteDate = getNoteDate(row);
  const key = makeNoteKey(row);

  if (!runState.visited.has(key)) {
    row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    row.click();
    runState.visited.add(key);
    await sleep(120);

    const bodyText = await waitForText();
    runState.cursor += 1;

    if (!bodyText) {
      sendToBackground(SIGNALS.ERROR, {
        noteKey: key,
        title,
        reason: 'EMPTY_BODY_TEXT',
      });
    }

    sendToBackground(SIGNALS.NOTE_CHUNK, {
      title,
      noteDate,
      noteKey: key,
      bodyText,
    });

    runState.progress += 1;
    return key;
  }

  return null;
}

async function scrollWindow(windowNode) {
  if (!windowNode) {
    return false;
  }

  const prevTop = windowNode.scrollTop;
  const nextTop = Math.min(
    windowNode.scrollHeight,
    prevTop + Math.max(200, Math.floor(windowNode.clientHeight * SCROLL_RATIO))
  );
  windowNode.scrollTop = nextTop;
  await sleep(SCROLL_WAIT_MS);

  if (windowNode.scrollTop === prevTop) {
    const manualTop = prevTop + 80;
    windowNode.scrollTop = Math.min(windowNode.scrollHeight, manualTop);
    await sleep(SCROLL_WAIT_MS);
  }

  return windowNode.scrollTop !== prevTop;
}

async function scrollUntilFreshRow(windowNode) {
  for (let i = 0; i < SCROLL_RETRY_LIMIT; i++) {
    const moved = await scrollWindow(windowNode);
    if (!moved) {
      return false;
    }

    const rows = getRows().filter(isCollectibleRow);
    const hasFresh = rows.some((row) => {
      const key = makeNoteKey(row);
      return !runState.visited.has(key);
    });
    if (hasFresh) {
      return true;
    }
    await sleep(180);
  }
  return false;
}

async function runExport() {
  const windowNode = getWindowNode();
  if (!windowNode) {
    sendToBackground(SIGNALS.ERROR, {
      reason: 'NO_LIST_WINDOW',
      title: 'system',
    });
    stopRun('missing-window');
    return;
  }

  const totalCount = parseTotalCountFromDomText(getCountNode()?.textContent || '');
  runState.totalCount = totalCount;
  runState.actualLimit = runState.targetCount > 0 ? runState.targetCount : totalCount;

  if (!runState.actualLimit || runState.actualLimit <= 0) {
    runState.actualLimit = Number.MAX_SAFE_INTEGER;
  }

  sendToBackground(SIGNALS.START_ACK, {
    targetCount: runState.targetCount,
    totalCount,
    actualLimit: runState.actualLimit,
  });

  let stallCount = 0;

  while (runState.isRunning && runState.progress < runState.actualLimit) {
    const rows = getRows().filter(isCollectibleRow);
    let addedThisRound = 0;

    for (const row of rows) {
      if (!runState.isRunning || runState.progress >= runState.actualLimit) {
        break;
      }

      const title = getTitle(row);
      const key = makeNoteKey(row);
      if (runState.visited.has(key)) {
        continue;
      }

      await clickAndExtract(row);
      addedThisRound += 1;
    }

    if (addedThisRound === 0) {
      stallCount += 1;
    } else {
      stallCount = 0;
    }

    if (stallCount >= STALL_LIMIT) {
      break;
    }

    const moved = await (addedThisRound > 0 ? scrollWindow(windowNode) : scrollUntilFreshRow(windowNode));
    if (!moved) {
      stallCount += 1;
    }
  }

  if (runState.isRunning) {
    console.log('[yinxiang-export][content] send DONE', {
      runId: runState.runId,
      extracted: runState.progress,
      totalCount: runState.totalCount,
    });
    sendToBackground(SIGNALS.DONE, {
      extracted: runState.progress,
      totalCount,
    });
  } else {
    console.log('[yinxiang-export][content] send STOPPED', {
      runId: runState.runId,
      extracted: runState.progress,
      reason: 'manual-stop',
    });
    sendToBackground(SIGNALS.STOPPED, {
      extracted: runState.progress,
      totalCount,
    });
  }

  runState.isRunning = false;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) {
    return;
  }

  if (message.type === SIGNALS.START) {
    console.log('[yinxiang-export][content] START received', {
      runId: message.runId,
      targetCount: message.targetCount,
      from: window.location.href,
    });
    const canRun = Boolean(getWindowNode());
    if (!canRun) {
      console.warn('[yinxiang-export][content] START rejected: NO_LIST_WINDOW', {
        href: window.location.href,
      });
      sendResponse({ ok: false, status: 'NO_LIST_WINDOW' });
      return;
    }

    const targetCount = Number(message.targetCount || 0);
    const runId = message.runId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setRunning(runId, targetCount, 0);
    runExport().catch((error) => {
      sendToBackground(SIGNALS.ERROR, {
        reason: `RUN_EXCEPTION: ${String(error?.message || error)}`,
        title: 'system',
      });
      stopRun('error');
      sendToBackground(SIGNALS.DONE, {
        extracted: runState.cursor,
      });
    });
    sendResponse({ ok: true, status: 'START_ACCEPTED' });
    return;
  }

  if (message.type === SIGNALS.STOP) {
    console.log('[yinxiang-export][content] STOP received', {
      runId: runState.runId,
      cursor: runState.cursor,
    });
    stopRun('manual');
    sendResponse({ ok: true, status: 'STOP_ACCEPTED' });
    return;
  }

  return true;
});
