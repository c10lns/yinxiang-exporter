# 印象笔记全量笔记导出 Chrome 插件设计（单文件 Markdown）

## 1. 目标与边界

- 目标：基于已登录的 `app.yinxiang.com` 页面，抓取“全部笔记”，导出为单个 `all-notes.md` 文件。
- 输出要求：
  - 每条笔记用一级标题表示标题
  - 正文为纯文本，禁止图片/附件等多媒体内容
  - 仅保留可见文本内容
- 约束：
  - 已知列表容器为 `div.NotesView-ScrollWindow`
  - 单条笔记为 `div.focus-NotesView-Note`（当前选中为 `...-selected`）
  - 笔记正文区域为 `body#tinymce`
  - 列表总数节点为 `div.qa-notesCount`
- 扩展参数：用户可设置“目标抓取条数”（用于小批量测试）
- 不实现：
  - 不支持导出 PDF/HTML
  - 不处理笔记图片/音视频/附件内容
  - 不绕过登录，不提供账号凭据管理

## 2. 方案选择与推荐

推荐采用“基于页面 DOM 的滚动 + 点击逐条采集 + 纯文本抽取”方案：

- 方案 1（推荐）：
  - 在 `NotesView-ScrollWindow` 区域内自动滚动并持续加载，逐条点击笔记预览正文
  - 从 iframe 内 `body#tinymce` 抽取纯文本并写入 markdown
  - 优点：与当前页面结构强绑定、可控且稳定；符合你提供的 DOM 信息。
- 方案 2（备选）：
  - 拦截网络接口返回内容
  - 优点是速度快，但存在接口变更和鉴权依赖，维护成本高，优先级较低。

最终选型：方案 1。

## 3. 设计目标

- **正确性优先**：尽量完整、稳定抓取全部几千+。
- **可恢复性**：支持中断后继续，记录进度与已导出项。
- **最小破坏**：仅抓取文本，不改动网站数据。
- **可见进度**：导出过程展示当前进度和阶段。
- **纯文本输出**：不保留富文本标记与媒体资源。

## 4. 系统架构

- 扩展采用 Manifest V3。
- 组件：
  - `popup`（或 `action` 页面）：启动、停止、设置 `targetCount`、显示进度、查看日志。
  - `content.js`（注入 `app.yinxiang.com`）：执行 DOM 扫描、滚动、点击与正文抓取。
  - `background.js`（service worker）：管理任务状态、持久化进度、生成并下载 Markdown 文件。
  - `storage`：`chrome.storage.local` 保存任务快照（`status`、`visitedKeys`、`exportedCount`、`noteMeta`）。

## 5. 数据流

1. 用户在已登录页面打开扩展并设置 `targetCount`（可空，空值默认抓取全部）。
2. `content.js` 校验目标 DOM 存在并启动采集。
3. 内容脚本读取 `div.qa-notesCount` 获取页面总数，并以 `targetCount`/总数计算实际要抓取上限。
4. `NotesView-ScrollWindow` 为虚拟列表：内容脚本不能按“累加 DOM 节点数”判断进度，而是“窗口扫描 + 滚动窗口复位/前进”策略：
   - 每次读取当前窗口中的 `div.focus-NotesView-Note`
   - 从每项提取标题（`div.focus-NotesView-Note-noteTitle.qa-title`）生成处理键
   - 过滤已处理后点击处理，处理后继续滚动，直到达到目标条数或无新增可处理项。
5. 点击待处理项后，等待正文区加载。
6. 正文区位于 `div#mceu_1 iframe` 内，通过 `iframe.contentDocument.body#tinymce` 读取文本。
7. 将 `{title, pureText}` 发送给 `background.js`。
8. `background.js` 按顺序拼接 Markdown 内容、持久化进度，全部完成后生成 `all-notes.md`。

## 6. 核心抓取逻辑

### 6.1 总数与目标条数

- 总数来源：`div.qa-notesCount`。
- 真实上限：`actualLimit = targetCount > 0 ? targetCount : totalCount`。
- popup 显示“已抓取 / 上限 / 估计总量”。

### 6.2 虚拟列表滚动策略

- 滚动目标：`document.querySelector('.NotesView-ScrollWindow')`。
- 因 DOM 复用，不能用“把所有 `.focus-NotesView-Note` 累进一个静态集合”方式。
- 算法：窗口驱动 + 标识去重
  - 初始化 `lastWindowBottom = -1`
  - 循环采集当前窗口可见项
  - 对窗口项提取标题并生成 `noteKey`
  - 逐项处理新项后，向下滚动 80%~100% 可视高度
  - 记录 `scrollTop` 与最近一段窗口里新 key 数
  - 若 `scrollTop` 未明显变化或新 key 连续 N 次为 0，则尝试短暂重试一次；超过阈值则终止
  - 任何时刻不超过 `actualLimit`。
- 兜底策略：在滚动过程中加入小延迟，防止页面更新慢导致漏抓。

### 6.3 列表项标识与去重

- 唯一 ID 不可直接使用 `data-id` 时：
  - 标题来源：`div.focus-NotesView-Note-noteTitle.qa-title` 的文本。
  - 标识建议：`noteKey = title + '|' + positionMarker + '|' + Math.round(itemTop)`。
  - `positionMarker` 由当前扫描序号或滚动窗口序号生成。
- 说明：使用标题 + 位置组合可应对重复标题，兼顾“能去重”与“顺序可回放”。

### 6.4 正文抽取与清洗

- 正文定位：
  - `const frame = document.querySelector('div#mceu_1 iframe')`
  - `const editorBody = frame?.contentDocument?.querySelector('body#tinymce')`
- 等待策略：
  - 轮询 `editorBody?.textContent` 的长度与变更次数稳定 N 次后才采集；
  - 若超时，记录失败并重试（默认 2 次）。
- 纯文本清洗：
  - 标准化换行（CRLF -> LF）
  - 去除首尾空行
  - 去掉全部空行（只保留非空文本行）
  - 连续空格压缩（可配置）
  - 移除空控制字符
- 输出片段格式：
  - `# {noteTitle}`
  - 空行
  - `{pureText}`
  - 空行 + `---` + 空行

## 7. 进度与恢复策略

- `chrome.storage.local` 存储：
  - `runId`
  - `isRunning`
  - `visitedKeys`
  - `cursorIndex`
  - `exportedCount`
  - `targetCount`
  - `totalCount`
  - `failedItems[]`
  - `errorLog[]`
- 导出过程中每 N 条或每 M 秒刷新一次状态。
- 若中断后重启：恢复到上次 `cursorIndex` 与 `visitedKeys`，并继续抓取剩余。

## 8. 失败处理

- 正文未稳定：记为失败，重试 2 次。
- 点击无效（DOM 变化）：重查当前列表中对应 title 并重试。
- 连续失败：展示暂停原因；允许用户手动恢复/停止。
- 全局失败记录：失败条目写入“导出失败清单”并继续执行后续笔记。

## 9. 安全、权限与合规考虑

- 使用最小权限：`host_permissions` 限定 `https://app.yinxiang.com/*`。
- 不采集 cookie/密码，不上传任何内容，仅本地生成文件。
- 不篡改页面 DOM，仅读取内容与触发页面正常点击。
- 仅保留明文文本，不抓取附件二进制。

## 10. 性能与稳定性

- 每条抓取加入节流，默认 200~500ms。
- 每 50 条持久化一次状态。
- 每次滚动与点击后等待 150~300ms 再执行下一步，降低限频风险。
- 若超出上限且 5 次内无新增 key，提前收敛并报“可能列表加载卡顿”。

## 11. 验收标准（Definition of Done）

- 在 `https://app.yinxiang.com/...` 已登录页面可点击“开始导出”。
- 支持设置目标抓取条数并成功进行小批量测试。
- 任务结束后下载 `all-notes.md`；
- 文件包含目标条数（或全部）笔记，标题为一级标题。
- 正文为去重空行后的纯文本；
- 附件、多媒体不出现正文内容块；
- 支持中断恢复并尽可能不重复、不遗漏。

## 12. 变更边界和后续

- DOM 结构变化优先通过适配器调整选择器映射，而非重写核心逻辑。
- 下一步可扩展：按时间范围筛选、按标签筛选、导出目录分组，不在当前版本实现。
