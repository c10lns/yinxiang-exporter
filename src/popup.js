import { SIGNALS } from './lib/signal.js';

const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const targetInput = document.getElementById('targetCount');
const stats = document.getElementById('stats');
const log = document.getElementById('log');

function appendLog(message) {
  log.textContent = `${new Date().toLocaleTimeString()}: ${message}\n${log.textContent}`;
}

function setRunning(running) {
  startBtn.disabled = !!running;
  stopBtn.disabled = !running;
}

function formatStats(state) {
  const exportedCount = state?.exportedCount || 0;
  const limit = state?.actualLimit || 0;
  const total = state?.totalCount || 0;

  if (state?.isRunning && limit > 0) {
    return `已导出: ${exportedCount} / ${limit}`;
  }

  if (state?.totalCount && state?.totalCount > 0) {
    return `当前总数: ${total}`;
  }

  return '已导出: 0 / 0';
}

async function isYinxiangTab(tab) {
  return Boolean(tab?.url && tab.url.startsWith('https://app.yinxiang.com/'));
}

async function refreshStatus() {
  chrome.runtime.sendMessage({ type: SIGNALS.STATUS }, (res) => {
    if (res?.ok) {
      setRunning(res.state?.isRunning);
      stats.textContent = formatStats(res.state || {});
    }
  });
}

startBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!(await isYinxiangTab(tab))) {
    appendLog('请先打开 https://app.yinxiang.com 并保持登录');
    return;
  }

  const targetCount = Number(targetInput.value || 0);
  chrome.runtime.sendMessage(
    {
      type: SIGNALS.START,
      targetCount,
      tabId: tab?.id || 0,
    },
    (res) => {
      if (!res?.ok) {
        appendLog(`启动失败: ${res?.reason || '后台未返回'}`);
        return;
      }

      setRunning(true);
      stats.textContent = formatStats(res.state);
      const actualLimit = res.state?.actualLimit || targetCount || '全部';
      appendLog(`开始导出，目标条数 ${actualLimit}`);
    }
  );
});

stopBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: SIGNALS.STOP }, () => {
    setRunning(false);
    appendLog('用户已停止');
    refreshStatus();
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message || !message.type) {
    return;
  }

  if (message.type === SIGNALS.DOWNLOAD_READY) {
    appendLog(`导出完成：${message.count} 条，下载文件 ${message.filename}`);
    refreshStatus();
  }

  if (message.type === SIGNALS.STOPPED) {
    const reason = message?.reason ? `（${message.reason}）` : '';
    appendLog(`导出已停止${reason}`);
    refreshStatus();
  }

  if (message.type === SIGNALS.DOWNLOAD_ERROR) {
    appendLog(`下载失败：${message.reason || '未知错误'}`);
    refreshStatus();
  }
});

setInterval(refreshStatus, 1000);
refreshStatus();
