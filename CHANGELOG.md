# Changelog

## 1.2.1 — 2026-12-11

修复侧栏「目标设备」标题重复、「添加 MAC」缺少输入校验，以及「我的设备」缺少表头和删除入口的问题。

### 修复

- **「目标设备」标题合并为一行**：删除输入框上方单独的「MAC 后四位」标签，标题改为「MAC 后缀四位定位」并与「添加一个 MAC」保持同一行；输入框继续通过 `aria-label` 保留无障碍名称
- **「添加 MAC」输入校验**：只接受 4 位十六进制，支持 `AA-BB`、`AA:BB`、`AABB` 三种写法（大小写均可）；非法输入时在输入框下方显示内联错误「请输入 4 位十六进制，例如 AA-BB / AA:BB / AABB」，不关闭弹窗、不写入；输入合法后错误自动清除；重复 MAC 仍会被拦截
- **「我的设备」表头与删除入口**：列表上方新增「设备 / 当前 IP / 状态 / 最后发现 / 操作」表头，与行数据共用栅格对齐并在滚动时吸顶；每行编辑旁新增「删除」按钮，点击后弹出确认框「确定删除「<设备名或 MAC>」吗？删除后需重新添加。」，确认后从列表与 localStorage 删除并刷新计数，取消则保留；删除和编辑按钮不会触发整行详情
- 版本号升至 1.2.1；未引入新依赖，也未采用 2.0 架构

## 1.2.0 — 2026-12-11

exe 窗口更紧凑，左侧栏新增页面导航，「我的设备」上限提升到 200。

### 变更

- **更紧凑的表头**：压缩窗口标题栏（56 → 40px）、「我的设备 / 全部设备」section header、表格工具栏与表头行的高度和内边距；1120×720 的 WebView2 窗口一屏能多显示几行设备
- **我的设备上限 8 → 200**：`SAVED_MACS_LIMIT` 改为 200，角标、上限提示与新增按钮状态同步；保存、去重与 localStorage 持久化逻辑保持不变
- **左侧栏页面导航**：新增「我的设备 / 全部设备」两个入口；应用启动默认进入「我的设备」，不再默认落在设备总表
- **全部设备页面**：「全部设备」页面承载原有的设备总表、搜索筛选（IP / MAC / 状态 / 网段）、排序、多选、复制 IP/MAC 与 CSV 导出；开始 MAC 后缀扫描时自动切换到该页面查看匹配结果
- 保留 MAC 后缀定位、扫描范围选择、扫描进度、我的设备增删改、主题切换与 CSV 导出等原有能力，未引入新前端/后端依赖，也不采用 2.0 的多页面 + SQLite 架构

## 1.1.0 — 2026-11-24

窗口从浏览器应用窗口改为 WebView2 原生窗口。

### 变更

- 使用 pywebview + WebView2（`edgechromium`）打开原生窗口，标题为「网络定位 / Network Locator」，无浏览器地址栏与标签页
- 窗口与任务栏使用应用自己的图标（`assets/network-locator.ico`）
- 本地 HTTP 服务保持不变：仍为 `127.0.0.1:18743`，页面通过同源 URL 加载
- WebView2 存储目录改为 `%LOCALAPPDATA%\NetworkLocator\webview`，常用 MAC 与主题在原生窗口下同样保留
- 启动器进程设置 AppUserModelID，任务栏按应用归组
- `--selftest` 增加 pywebview 模块、应用图标与 WebView2 运行时报告
- 构建流水线显式收集 `webview.platforms.edgechromium`，并在自检中校验 pywebview 已打进 EXE

### 回退与安全网

- 找不到 WebView2 运行时、或原生窗口启动异常时，自动回退到 Edge/Chrome `--app` 应用窗口
- Edge/Chrome 也不可用时，使用默认浏览器打开，并弹出提示说明关闭提示即退出
- 原生窗口 15 秒内没有完成页面加载会被关闭并回退，避免停留在空白窗口
- 新增 `NETWORK_LOCATOR_GUI=auto|native|app-window|browser`，便于排查环境问题
- 新增 `PRIVACY.md`，补齐数据存放路径、上传说明、第三方组件、权限与卸载删除范围

## 1.0.0 — 2026-11-24

首个 Windows 单文件版本，功能对齐 TOS `network-locator` 1.3.7。

### 新增

- Windows 网卡发现：`GetAdaptersInfo`，并带有 PowerShell `Get-NetIPConfiguration` 回退
- 虚拟网卡过滤：Hyper-V、WSL、VMware、VirtualBox、Docker、Tailscale 等
- ARP 邻居表读取：`arp.exe -a -N`，兼容中英文 Windows 输出
- 并发 ping 扫描、UDP ARP 预热、进度与开始/停止状态机
- 本地 HTTP 服务 `127.0.0.1:18743`，复用 TOS 版 WebUI
- Edge/Chrome `--app` 应用窗口，回退默认浏览器
- 设备总表、筛选、排序、复制、CSV 导出、主题切换、工具提示、常用 MAC
- 日志与配置写入 `%LOCALAPPDATA%\NetworkLocator`
- `--selftest`、`--serve-only`、`--ready-file`、`--duration` 自动化验证入口

### 适配说明

- TOS 的 Unix socket 与 iframe 代理改为同源本地 HTTP
- `ip neigh` 的状态改为：ping 响应为 `REACHABLE`，仅 ARP 缓存为 `STALE`，本机为 `LOCAL`
- WebUI 中平台会话/代理相关提示改为本地服务提示