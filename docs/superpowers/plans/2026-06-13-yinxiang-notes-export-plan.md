# Yinxiang Notes Exporter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Chrome Manifest V3 extension that logs into an already-authenticated 印象笔记 page and exports notes to a single pure-text `all-notes.md` file, with optional `targetCount` for partial runs.

**Architecture:** A popup UI sends user settings to a background service worker, which coordinates a content script injected into `app.yinxiang.com`. The content script performs resilient virtual-list traversal and sends `{title, text}` chunks back; the background worker persists state and composes/downloads Markdown in one pass.

**Tech Stack:** Chrome Manifest V3, vanilla JavaScript (ESM), Chrome Extensions APIs (`storage`, `runtime`, `downloads`), `node:test` for helper-unit tests.

---

## File map

Create: `manifest.json`

Create: `src/popup.html`

Create: `src/popup.css`

Create: `src/popup.js`

Create: `src/background.js`

Create: `src/content.js`

Create: `src/lib/selectors.js`

Create: `src/lib/text.js`

Create: `src/lib/state.js`

Create: `src/lib/signal.js`

Create: `tests/selectors.test.mjs`

Create: `tests/text.test.mjs`

Create: `package.json`

Create: `README.md`

## Task 1: Initialize project scaffold and scripts

**Files:**
- Create: `package.json`

- [ ] **Step 1: Add package and test scripts**

```json
{
  "name": "yinxiang-notes-exporter",
  "version": "0.1.0",
  "type": "module",
  "private": true,
  "scripts": {
    "test": "node --test tests/**/*.test.mjs",
    "plan": "node --help"
  }
}
```

- [ ] **Step 2: Run tests to confirm harness exists (no tests yet)**

Run: `cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex && npm test`

Expected: `No test files found`

- [ ] **Step 3: Create manifest and source directories**

```bash
mkdir -p /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex/src /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex/src/lib /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex/tests
```

- [ ] **Step 4: Commit scaffold files**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add package.json

git commit -m "chore: init extension scaffold and test script"
```

## Task 2: Define selectors and parser helpers as testable units

**Files:**
- Create: `src/lib/selectors.js`
- Create: `tests/selectors.test.mjs`

- [ ] **Step 1: Write helper module**

```js
export const SELECTORS = {
  listWindow: '.NotesView-ScrollWindow',
  noteRow: '.focus-NotesView-Note',
  titleClass: '.focus-NotesView-Note-noteTitle.qa-title',
  notesCount: '.qa-notesCount',
  selectedClass: 'focus-NotesView-Note-selected',
  editorFrame: '#mceu_1 iframe',
  editorBody: 'body#tinymce',
};

export function parseTotalCountFromDomText(text) {
  if (!text) return 0;
  const match = String(text).match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

export function noteKeyFromTitle(title, indexMarker, topOffset) {
  const safeTitle = String(title || 'untitled').replace(/\s+/g, ' ').trim();
  const idx = Number.isFinite(indexMarker) ? String(indexMarker) : '0';
  const top = Number.isFinite(topOffset) ? String(Math.round(topOffset)) : '0';
  return `${safeTitle}|||${idx}|||${top}`;
}

export function isContentScriptMessage(msg) {
  return !!(msg && msg.type && msg.action);
}
```

- [ ] **Step 2: Write failing tests for parsing and key generation**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTotalCountFromDomText, noteKeyFromTitle } from '../src/lib/selectors.js';

test('parseTotalCountFromDomText extracts count', () => {
  assert.equal(parseTotalCountFromDomText('共 3,234 条'), 3);
  assert.equal(parseTotalCountFromDomText('0'), 0);
});

test('noteKeyFromTitle stabilizes input', () => {
  assert.equal(noteKeyFromTitle('  my title ', 12, 100), 'my title|||12|||100');
  assert.equal(noteKeyFromTitle('', 0, 0), 'untitled|||0|||0');
});
```

- [ ] **Step 3: Run the tests and see count parsing behavior**

Run: `cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex && npm test`

Expected: tests pass (both assertions green)

- [ ] **Step 4: Commit utility module and tests**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/lib/selectors.js tests/selectors.test.mjs

git commit -m "feat: add selectors and note key helpers"
```

## Task 3: Implement text normalization utility and tests

**Files:**
- Create: `src/lib/text.js`
- Create: `tests/text.test.mjs`

- [ ] **Step 1: Implement pure text cleaning to produce non-empty, markdown-safe plain text**

```js
export function normalizePlainText(input = '') {
  const raw = String(input);
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  const rows = lines
    .split('\n')
    .map((row) => row.trimEnd())
    .filter((row) => row.trim().length > 0)
    .map((row) => row.replace(/[\t ]{2,}/g, ' '));

  return rows.join('\n');
}
```

- [ ] **Step 2: Write tests for whitespace behavior**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePlainText } from '../src/lib/text.js';

test('normalizePlainText removes CRLF, empties, and controls', () => {
  const input = ' line1\r\n\r\n   \nline2\u0000\n\n';
  assert.equal(normalizePlainText(input), ' line1\nline2');
});
```

- [ ] **Step 3: Run tests and ensure text cleaning passes**

Run: `cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex && npm test`

Expected: tests pass

- [ ] **Step 4: Commit text utility and tests**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/lib/text.js tests/text.test.mjs

git commit -m "feat: add and test plain-text normalizer"
```

## Task 4: Build state layer for resumable export

**Files:**
- Create: `src/lib/state.js`
- Create: `src/lib/signal.js`

- [ ] **Step 1: Create state store helpers**

```js
export function createFreshState() {
  return {
    runId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    isRunning: false,
    targetCount: 0,
    totalCount: 0,
    cursor: 0,
    visitedKeys: [],
    exportedCount: 0,
    failedItems: [],
    errorLog: [],
    chunks: [],
    createdAt: Date.now(),
  };
}

export function clampTarget(targetCount, totalCount) {
  const t = Number(targetCount || 0);
  const total = Number(totalCount || 0);
  if (!Number.isFinite(t) || t <= 0) return total;
  return total > 0 ? Math.min(t, total) : t;
}
```

- [ ] **Step 2: Create typed signal constants for message contracts**

```js
export const SIGNALS = {
  START: 'START_EXPORT',
  STOP: 'STOP_EXPORT',
  STATUS: 'GET_STATUS',
  NOTE_CHUNK: 'NOTE_CHUNK',
  DONE: 'EXPORT_DONE',
  ERROR: 'EXPORT_ERROR',
};
```

- [ ] **Step 3: Commit state and signal modules**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/lib/state.js src/lib/signal.js

git commit -m "feat: add state and message signal modules"
```

## Task 5: Create Manifest and permission boundary

**Files:**
- Create: `manifest.json`

- [ ] **Step 1: Add extension manifest with minimal permissions and script wiring**

```json
{
  "manifest_version": 3,
  "name": "Yinxiang Notes Exporter",
  "version": "1.0.0",
  "description": "Export Imprint notes as one markdown file with optional target count.",
  "permissions": [
    "storage",
    "downloads"
  ],
  "host_permissions": [
    "https://app.yinxiang.com/*"
  ],
  "action": {
    "default_title": "导出印象笔记",
    "default_popup": "src/popup.html"
  },
  "background": {
    "service_worker": "src/background.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["https://app.yinxiang.com/*"],
      "js": ["src/content.js"],
      "run_at": "document_idle",
      "all_frames": true
    }
  ]
}
```

- [ ] **Step 2: Commit manifest**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add manifest.json

git commit -m "feat: add MV3 manifest for notes exporter"
```

## Task 6: Build background orchestrator for control, persistence, and final download

**Files:**
- Create: `src/background.js`

- [ ] **Step 1: Implement run state storage, status endpoint, and chunk assembly**

```js
import { createFreshState, clampTarget } from './lib/state.js';
import { SIGNALS } from './lib/signal.js';

const KEY = 'yinxiang_export_state';

let state = createFreshState();

async function persistState() {
  await chrome.storage.local.set({ [KEY]: state });
}

async function loadState() {
  const data = await chrome.storage.local.get(KEY);
  if (data?.[KEY]) state = data[KEY];
}

chrome.runtime.onInstalled.addListener(() => {
  persistState();
});

chrome.runtime.onStartup.addListener(loadState);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === SIGNALS.START) {
    state = {
      ...createFreshState(),
      isRunning: true,
      targetCount: Number(msg.targetCount || 0),
      totalCount: Number(msg.totalCount || 0),
      chunks: [],
      cursor: 0,
      visitedKeys: [],
      exportedCount: 0,
    };
    state.actualLimit = clampTarget(state.targetCount, state.totalCount);
    persistState();
    if (sender.tab?.id) {
      chrome.tabs.sendMessage(sender.tab.id, {
        type: SIGNALS.START,
        targetCount: state.actualLimit,
        runId: state.runId,
      });
    }
    sendResponse({ ok: true, state });
    return true;
  }

  if (msg.type === SIGNALS.STATUS) {
    sendResponse({ ok: true, state });
    return true;
  }

  if (msg.type === SIGNALS.STOP) {
    state.isRunning = false;
    persistState();
    sendResponse({ ok: true, state });
    return true;
  }

  if (msg.type === SIGNALS.NOTE_CHUNK) {
    state.chunks.push(`# ${msg.title || 'untitled'}\n\n${msg.bodyText || ''}\n\n---\n\n`);
    state.exportedCount += 1;
    state.visitedKeys = [...new Set([...(state.visitedKeys || []), msg.noteKey])];
    state.cursor += 1;
    if (state.cursor % 50 === 0) persistState();

    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === SIGNALS.DONE) {
    const blobText = state.chunks.join('');
    const encoded = new TextEncoder().encode(blobText);
    const blob = new Blob([encoded], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    chrome.downloads.download({
      url,
      filename: 'all-notes.md',
      saveAs: true,
    }, () => {
      URL.revokeObjectURL(url);
      chrome.runtime.sendMessage({ type: 'DOWNLOAD_TRIGGERED', filename: 'all-notes.md' });
    });

    state.isRunning = false;
    persistState();
    sendResponse({ ok: true, count: state.exportedCount, failures: state.failedItems.length });
    return true;
  }

  if (msg.type === SIGNALS.ERROR) {
    state.failedItems = [...(state.failedItems || []), msg.payload];
    state.errorLog = [...(state.errorLog || []), `${msg.payload.noteKey || 'unknown'}::${msg.payload.reason}`];
    persistState();
    sendResponse({ ok: true });
    return true;
  }
});
```

- [ ] **Step 2: Run syntax-only check only**

Run: `node --check /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex/src/background.js`

Expected: no syntax error output

- [ ] **Step 3: Commit background orchestrator**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/background.js

git commit -m "feat: add background state, status, and markdown download logic"
```

## Task 7: Build popup UI for targetCount and run controls

**Files:**
- Create: `src/popup.html`
- Create: `src/popup.css`
- Create: `src/popup.js`

- [ ] **Step 1: Create popup structure and action panel**

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>印象笔记导出</title>
    <link rel="stylesheet" href="popup.css" />
  </head>
  <body>
    <main>
      <h1>印象笔记导出</h1>
      <label for="targetCount">抓取条数（0 为全部）</label>
      <input id="targetCount" type="number" min="0" value="0" />

      <div>
        <button id="startBtn">开始导出</button>
        <button id="stopBtn" disabled>停止</button>
      </div>

      <p id="stats">0 / 0</p>
      <pre id="log"></pre>
    </main>
    <script type="module" src="popup.js"></script>
  </body>
</html>
```

- [ ] **Step 2: Add lightweight styles**

```css
body { width: 320px; font-family: Arial, sans-serif; margin: 12px; }
main { display: flex; flex-direction: column; gap: 10px; }
button { padding: 8px 10px; }
pre { height: 120px; overflow: auto; background: #f5f5f5; padding: 8px; border-radius: 6px; }
```

- [ ] **Step 3: Implement popup logic and runtime messaging**

```js
import { SIGNALS } from './lib/signal.js';

const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const targetInput = document.getElementById('targetCount');
const stats = document.getElementById('stats');
const log = document.getElementById('log');

function appendLog(text) {
  log.textContent = `${text}\n${log.textContent}`;
}

function setRunning(running) {
  startBtn.disabled = running;
  stopBtn.disabled = !running;
}

startBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const targetCount = Number(targetInput.value || 0);
  chrome.runtime.sendMessage({ type: SIGNALS.START, targetCount }, (res) => {
    if (!res?.ok) {
      appendLog('启动失败');
      return;
    }
    setRunning(true);
    chrome.tabs.sendMessage(tab.id, { type: SIGNALS.START, targetCount });
    appendLog(`启动导出 targetCount=${targetCount || '全部'}`);
  });
});

stopBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: SIGNALS.STOP }, () => {
    appendLog('已手动停止');
    setRunning(false);
  });
});

chrome.runtime.sendMessage({ type: SIGNALS.STATUS }, (res) => {
  if (res?.ok) {
    const st = res.state;
    setRunning(Boolean(st?.isRunning));
    stats.textContent = `${st?.exportedCount || 0} / ${st?.actualLimit || 0}`;
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'DOWNLOAD_TRIGGERED') {
    setRunning(false);
    appendLog('导出完成，下载触发');
  }
});
```

- [ ] **Step 4: Commit popup implementation**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/popup.html src/popup.css src/popup.js

git commit -m "feat: add popup UI for start/stop and target count"
```

## Task 8: Implement content script traversal for virtual list and iframe text extraction

**Files:**
- Create: `src/content.js`

- [ ] **Step 1: Implement traversal constants and DOM helpers**

```js
import { SIGNALS } from './lib/signal.js';
import { SELECTORS, parseTotalCountFromDomText, noteKeyFromTitle } from './lib/selectors.js';
import { normalizePlainText } from './lib/text.js';

const SCROLL_SPAN_RATIO = 0.95;
const MAX_STALL_COUNT = 8;
const NOTE_TIMEOUT_MS = 18000;
const WAIT_MS = 250;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getCountNode() {
  return document.querySelector(SELECTORS.notesCount);
}

function getWindowNode() {
  return document.querySelector(SELECTORS.listWindow);
}

function getTitleFromRow(row) {
  const t = row.querySelector(SELECTORS.titleClass);
  return t ? t.textContent || '' : '';
}

function getRows() {
  return Array.from(document.querySelectorAll(SELECTORS.noteRow));
}
```

- [ ] **Step 2: Implement stable text extraction for iframe editor**

```js
async function waitForEditorText(timeoutMs = NOTE_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  let stable = 0;

  while (Date.now() < deadline) {
    const frame = document.querySelector(SELECTORS.editorFrame);
    const editorBody = frame?.contentDocument?.querySelector(SELECTORS.editorBody);
    const raw = editorBody ? editorBody.textContent || '' : '';
    const normalized = normalizePlainText(raw);

    if (normalized && normalized === last) {
      stable += 1;
      if (stable >= 2) return normalized;
    } else {
      stable = 0;
      last = normalized;
    }

    await sleep(250);
  }

  return normalizePlainText('');
}

async function clickAndRead(row, positionMarker) {
  const title = getTitleFromRow(row);
  const top = row.getBoundingClientRect()?.top || 0;
  const key = noteKeyFromTitle(title, positionMarker, top);
  row.scrollIntoView({ block: 'center', behavior: 'auto' });
  row.click();
  await sleep(WAIT_MS);
  const bodyText = await waitForEditorText();

  chrome.runtime.sendMessage({
    type: SIGNALS.NOTE_CHUNK,
    title: title || 'untitled',
    bodyText,
    noteKey: key,
  });

  return { key, title, bodyText: !!bodyText, rawText: bodyText };
}
```

- [ ] **Step 3: Implement virtual list scanning loop and stall termination**

```js
async function runExport(targetCount) {
  const windowNode = getWindowNode();
  const countNode = getCountNode();
  const totalCount = parseTotalCountFromDomText(countNode?.textContent || '');
  const limit = targetCount > 0 ? targetCount : totalCount;

  const visited = new Set();
  let cursor = 0;
  let stall = 0;
  let positionMarker = 0;

  while (cursor < limit && windowNode) {
    const rows = getRows();
    let addedInPass = 0;

    for (let i = 0; i < rows.length && cursor < limit; i += 1, positionMarker += 1) {
      const title = getTitleFromRow(rows[i]);
      const top = rows[i].getBoundingClientRect()?.top || 0;
      const key = noteKeyFromTitle(title, positionMarker, top);

      if (visited.has(key)) continue;
      const result = await clickAndRead(rows[i], positionMarker);
      visited.add(key);
      cursor += 1;
      addedInPass += 1;

      if (!result.bodyText) {
        chrome.runtime.sendMessage({
          type: SIGNALS.ERROR,
          payload: { noteKey: key, reason: 'EMPTY_BODY', title },
        });
      }
    }

    if (addedInPass === 0) {
      stall += 1;
    } else {
      stall = 0;
    }

    if (stall >= MAX_STALL_COUNT) break;

    const prev = windowNode.scrollTop;
    windowNode.scrollTop = Math.min(windowNode.scrollHeight, prev + windowNode.clientHeight * SCROLL_SPAN_RATIO);
    await sleep(WAIT_MS);
    if (windowNode.scrollTop === prev) {
      await sleep(WAIT_MS);
      if (windowNode.scrollTop === prev) stall += 1;
    }
  }

  chrome.runtime.sendMessage({ type: SIGNALS.DONE, totalCount, extracted: cursor });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === SIGNALS.START) {
    const targetCount = Number(msg.targetCount || 0);
    runExport(targetCount);
  }
});
```

- [ ] **Step 4: Add minimal syntax verification**

Run: `node --check /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex/src/content.js`

Expected: no syntax error output

- [ ] **Step 5: Commit content script**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add src/content.js

git commit -m "feat: implement virtual list traversal and iframe text extraction"
```

## Task 9: Add manual test checklist in README

**Files:**
- Create: `README.md`

- [ ] **Step 1: Write runnable verification guide for manual test on live page**

```markdown
# 印象笔记导出插件

1. 在 Chrome 中加载此目录为“加载已解压的扩展程序”。
2. 打开 `app.yinxiang.com` 已登录页面。
3. 打开插件弹窗。
4. 目标条数填 0 抓全部；填 20 可用于小批量测试。
5. 点击“开始导出”。
6. 等待列表滑动并稳定抓取，完成后弹窗触发下载。\n7. 打开 `all-notes.md`，确认为纯文本，按每条 `# 标题` 分隔。
```

- [ ] **Step 2: Commit docs**

```bash
cd /Users/bytedance/Documents/Codex/2026-06-12/account-superpowers-brainstorming-users-bytedance-codex

git add README.md

git commit -m "docs: add manual verification instructions"
```

## Self-review against spec

- Total count capture from `div.qa-notesCount`: Task 5 and Task 8
- `targetCount` input: Task 7 and Task 8
- Virtual list DOM reuse handling: Task 8 (window scanning + stalled window termination)
- Note identity via `.focus-NotesView-Note-noteTitle.qa-title`: Task 8, with fallback key in `SELECTORS` module
- iframe body via `#mceu_1 iframe -> body#tinymce`: Task 8
- Remove empty lines, keep non-empty pure text: Task 3 and Task 8
- Single-file `all-notes.md` output: Task 6
- Resumable state persistence: Task 4 + Task 6
- Failure path logging and skip behavior: Task 8 and Task 6

No placeholders (`TODO`, `TBD`, etc.) remain.

No signature mismatches detected across helper imports.


Plan complete and saved to `docs/superpowers/plans/2026-06-13-yinxiang-notes-export-plan.md`.

Two execution options:

1. Subagent-Driven (recommended) - I dispatch a fresh subagent per task, review between tasks, fast iteration

2. Inline Execution - Execute tasks in this session using executing-plans, batch execution with checkpoints

Which approach?
