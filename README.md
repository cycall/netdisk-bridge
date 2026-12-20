# 网盘直下（Netdisk Bridge）

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

版本变更记录见 [CHANGELOG.md](https://github.com/cycall/netdisk-bridge/blob/main/CHANGELOG.md)。

一个 Chrome MV3 扩展 + Windows 本地加速助手，用来把
**百度网盘 / 夸克网盘 / 迅雷云盘 / UC 网盘 / 天翼云盘 / 移动云盘** 的分享文件直接交给
Chrome 原生下载器或本地多线程下载器，不需要安装官方网盘客户端。

> **风险提示**：这是一个非官方工具，调用的是各网盘网页端自己的接口。
> 接口、签名、UA 校验和风控策略随时可能变化；使用“高速”多线程、修改 UA、
> 自动临时转存等行为可能触发账号风控。请先阅读下面的「原理」和「风险」，
> 自行评估账号与合规风险。作者不提供任何担保。

## 功能

- 分享页右下角悬浮按钮，列出分享里的文件（支持文件夹展开）。
- 文件面板内置实时搜索框，可按文件名或文件夹路径筛选，支持空格分隔多个关键词。
- 两种下载方式：
  - **浏览器**：`chrome.downloads` 交给 Chrome 官方下载器。
  - **高速**：本机 Node 助手使用多连接 Range 下载，支持断线续传/自动重试。
- 浏览器下载通过 `declarativeNetRequest` 补上网盘下载要求的 UA / Referer / Cookie。
- 百度 OAuth 授权页可自动打开、捕获回调里的 access_token；自动按钮点击失败时，
  页面会显示提示，手动点一次「授权/同意」即可。
- 自动临时转存和下载完成后清理（百度 / 夸克 / 迅雷），文件不经过自建服务器。
- 下载失败时会把错误写到本机
  `%LOCALAPPDATA%\NetdiskBridge\diag.log`，方便排查。

## 快速安装（推荐）

1. 打开 [Releases](https://github.com/cycall/netdisk-bridge/releases/latest)，下载
   `NetdiskBridge.zip` 并解压。
2. 运行解压目录里的 `install.cmd`。
   安装器会把扩展、本地助手、文档和 `LICENSE` 复制到 `%LOCALAPPDATA%\NetdiskBridge`，
   生成本机随机助手 token，启动助手并设置登录自启，同时在桌面创建
   「打开 Chrome」「扩展文件夹」等快捷方式。
3. 在 Chrome 打开 `chrome://extensions/`，打开「开发者模式」，
   点「加载已解压的扩展程序」，选择：
   `%LOCALAPPDATA%\NetdiskBridge\extension`
4. 打开任意支持的分享页，点右下角「网盘直下」。

安装包自带 Windows 版 Node 助手，不需要另外安装 Node.js。

安装或更新扩展后，如果之前已经加载过扩展，需要到扩展管理页点一次「刷新」；
也可以点扩展图标的弹窗，再点「打开扩展管理页」。Chrome 不允许从命令行直接
打开 `chrome://` 页面，所以安装器的桌面快捷方式只会打开 Chrome。

> Chrome 稳定版不允许命令行静默加载扩展，第 3 步需要手动点一次，仅做一次。

## 使用

- **百度**：首次下载会打开百度授权标签页，点一次「授权/同意」即可；之后会记住令牌。
- **夸克**：公开分享的图片可以直接下载；其他文件按网盘要求登录。
- **UC**：单张图片支持游客直链；普通文件需要在页面登录 UC 账号。
- **迅雷**：普通文件需要先登录，然后自动临时转存到你的网盘、取直链，下载完成后清理；
  如果提示需要登录，先在当前网页登录再点面板里的刷新。
- **天翼云盘**：分享列表可以直接读取；下载直链需要先登录天翼云盘网页。部分分享的文件夹会递归展开。
- **移动云盘**：分享列表可以直接读取；下载直链需要先登录移动云盘网页。多级文件夹会递归展开。
- 文件很多时可以在面板顶部搜索框里输入文件名或文件夹路径，实时筛选；文件夹内容可在页面中进入文件夹后用「读取当前页」。

## 原理：它是怎么拿到下载地址的

这些网盘的分享页本身并没有一个对所有文件都开放的“官方直链 API”。
本工具做的事情，是把**你在浏览器里本来就能点的网页操作**自动化：

1. **利用网页自己的会话**
   - 扩展的 content script 运行在分享页里，能读到页面已有的分享上下文
     （百度 `locals`、`jsToken`、`sekey`；迅雷登录后的凭据和设备 ID 等）。
   - background service worker 通过 `host_permissions` 调用各网盘网页端正在使用的
     接口，请求时会带上你浏览器里的 Cookie 和必要的 UA / Referer / Origin。
   - 因为用的是你自己的登录态，所以能看到你本来就能看到的文件。

2. **解析和取直链**
   - **百度**：校验提取码（`/share/verify`，写入 `BDCLND`），从分享页读取文件列表，
     用 `/share/tplconfig` 取得 `sign/timestamp`，再调用
     `/api/sharedownload` 获取临时直链。部分文件需要先通过 OAuth 授权，再利用
     百度网盘 OpenAPI 把文件临时转存到自己的网盘后取下载地址。
   - **夸克**：`drive-pc.quark.cn/1/clouddrive` 的 token → detail → download 流程；
     优先直接取分享文件的下载地址，遇到限制再自动临时转存到自己的网盘，
     通过 `file/download` 取直链，下载完成后再删除临时文件。
   - **UC**：`pc-api.uc.cn/1/clouddrive` 的 token → detail → file/download；
     单张图片在游客态也能拿到直链，其他文件按服务端要求登录。
   - **迅雷**：`api-pan.xunlei.com/drive/v1`。先申请 captcha_token，
     读取分享目录和 `/share/file_info`；普通文件没有游客直链时，
     调用 `/share/restore` 临时恢复到自己的网盘，轮询 `/tasks/{id}`，
     再用 `/files/{id}` 取下载地址，下载完成后再清理。
   - **天翼云盘**：`getShareInfoByCodeV2.action` 读取分享信息和提取码状态，
     用 `listShareDir.action` 递归展开文件夹；下载时通过 `ssoH5.action` 取得登录态
     对应的 AccessToken，再用 MD5 签名调用 `getFileDownloadUrl.action` 取直链。
   - **移动云盘**：`getOutLinkInfoV6` 递归读取分享目录（`pCaID=root` 起始），
     下载时读取浏览器里的移动云盘登录 Cookie，按服务端要求计算 `mcloud-sign`，
     调用 `dlFromOutLinkV3` 取直链。分享列表本身不要求登录，取直链需要登录。
   - 迅雷的请求需要复刻网页端的客户端版本、设备 ID 和 MD5 签名；
     百度下载接口要求 `bdstoken`、`sekey`、`sign`、`timestamp`、`logid` 等参数。
     这些参数都是网页端在页面加载时自己生成的。

3. **下载**
   - **浏览器模式**：把临时直链交给 `chrome.downloads.download`。
     扩展用 `declarativeNetRequest` 临时加上 UA/Referer（以及夸克/UC 需要的 Cookie），
     因为网盘 CDN 会检查这些请求头。
   - **高速模式**：直链和请求头交给本机 Node 助手。助手先发 `Range: bytes=0-0`
     探测服务器是否支持分片，然后按 `connections`（默认 32）并发下载多个 Range 分片，
     写入预分配文件，分片失败会自动从当前进度重试；连续失败会退回单连接；
     全部完成后再重命名为最终文件。
   - **Cookie 捕获**：夸克直链需要 `__pugs` 这类由接口响应 `Set-Cookie` 下发的 Cookie。
     扩展用 `webRequest` 观察响应头并合并到下载请求的 Cookie 中；这个 Cookie 只存在内存里。

4. **授权**
   - 百度采用 OAuth 隐式授权：扩展打开 `openapi.baidu.com` 授权页，
     在回调 `login_success#access_token=...` 里读取 token，保存到
     `chrome.storage.local`，之后用于百度网盘 OpenAPI。
   - 令牌只保存在本机浏览器存储中，不上传到任何自建服务器。

5. **自动转存和清理**
   - 需要转存的平台，会把你选中的文件（或文件夹里的条目）临时保存到你自己的网盘；
     设置里可以关闭“自动清理”。
   - 清理不会在取链后立即执行：扩展会等浏览器下载完成或本地助手任务结束后再删除
     临时文件；下载失败/中断会先保留 30 分钟，便于重试。
   - 百度转存使用专用的随机临时目录，不再按名字/大小在根目录反查文件。
   - 清理失败会在后台重试；多次失败后文件可能留在网盘，需要手动删除，并会写入
     `%LOCALAPPDATA%\NetdiskBridge\diag.log`。

## 怎么做的（实现结构）

```
分享页
  ├─ content/panel.js          # Shadow DOM 面板：文件列表、按钮、进度、设置
  ├─ content/page-bridge.js    # MAIN world：读取页面 locals/JS 变量/迅雷登录态
  └─ content/oauth-auto.js     # openapi.baidu.com 授权页自动点击/提示
          │ chrome.runtime.sendMessage
          ▼
background.js（MV3 Service Worker）
  ├─ lib/sites/{baidu,quark,uc,xunlei}.js  # 每个网盘的分享解析/取链/转存/清理
  ├─ lib/dnr.js                # 临时改写请求头；浏览器下载规则
  ├─ lib/cookies.js / cookie-capture.js    # Cookie 合并、Set-Cookie 捕获
  ├─ lib/baidu-auth.js         # OAuth 标签页、token 捕获与缓存
  └─ chrome.downloads / chrome.webRequest / chrome.storage
          │ HTTP（仅 127.0.0.1）
          ▼
helper/helper.mjs（Node.js）
  ├─ /download  多线程 Range、断线重试、失败回退单连接
  ├─ /status    进度
  ├─ /reveal、/open-downloads、/open-helper-folder
  └─ /diag     把扩展错误写到本地诊断日志
```

- 扩展用 MV3 Service Worker，无远程代码；所有业务逻辑都在本仓库里。
- **浏览器模式不依赖本地助手**；本地助手只是可选的提速/续传组件。
- 安装器 `installer/install.ps1` 负责复制扩展、`node.exe`、助手、脚本、许可证和
  自启 VBS，并创建桌面快捷方式。
- `scripts/build.ps1`：在源码仓库里组装 `dist/NetdiskBridge` 和
  `dist/NetdiskBridge.zip`。

## 风险与注意事项

1. **接口不是官方的，随时可能失效**
   本工具依赖各网盘网页端接口、签名算法和客户端常量。网盘更新后，
   可能出现取链失败、验证码、要求升级客户端或直接拒绝请求；届时需要改代码。
2. **账号风控风险**
   多连接下载、改写 UA/Referer、自动转存、频繁请求都可能被服务端识别为异常行为，
   可能导致限速、临时限制或更严重的账号处理。作者无法预测各平台策略；
   如果担心账号安全，请降低连接数（设置里可调），或只用浏览器单线程模式。
3. **第三方 OAuth 客户端**
   百度授权使用的是公开开源项目中常用的客户端 ID，授权页显示的应用名称
   可能不是“网盘直下”。授权令牌只保存在本机浏览器存储中，用于调用百度 API；
   如果你介意，可以自己在百度开放平台申请应用并替换
   `extension/lib/baidu-auth.js` 里的客户端 ID。
4. **自动转存会临时占用你的网盘**
   百度/夸克/迅雷的部分文件会被自动保存到你的网盘再取直链，下载完成后尝试自动删除。
   删除失败时文件会留下；设置里关闭“自动清理”也会留下。请自行检查网盘空间和文件。
5. **本地助手的安全边界**
   助手只监听 `127.0.0.1:17568`。每个安装实例在安装时生成一个随机 token，
   写入 `%LOCALAPPDATA%\NetdiskBridge\token.txt` 并注入已安装的扩展；请求必须携带
   该 token，浏览器 Origin 还必须是本扩展（无 Origin 的本机工具仍需 token）。
   源码和发布包里的 `extension/config.js` 只有占位符，不包含真实 token。
   不要把 `token.txt` 暴露给不受信任的程序，也不要把 `127.0.0.1:17568` 映射到公网。
   发布包里的 `node.exe` 来自 Node.js 官方 Windows 构建，安装器不签任何二进制；
   请自行审查源码后再运行。
6. **扩展权限较大**
   为了调用网盘接口和改写下载请求头，扩展申请了多个网盘域名和 `cookies` /
   `webRequest` / `declarativeNetRequest` / `downloads` 权限。这是功能所需，
   但也意味着它能看到这些域名下的 Cookie。不要安装来路不明的二次修改版。
7. **速度不保证**
   默认 32 连接可能受服务器限速、分片拒绝、网络质量影响；不保证会员级速度，
   也不保证每次都能断点续传。浏览器模式的速度还受 CDN 对单连接的限制。
8. **合规与版权**
   请只下载你有权访问、复制和使用的文件，遵守各网盘服务条款和当地法律。
   本工具不提供任何网盘内容；分享链接和文件都在第三方平台。
9. **尚未在真实账号上完整回归的功能**
   迅雷登录后的临时转存/清理、UC 非图片的登录下载尚未做完整真实账号回归；
   百度浏览器下载、夸克公开分享、UC 公开图片等已经实测。请用在重要下载前先小文件试。
10. **不在 Chrome 应用商店**
   扩展以“已解压”方式加载，需要开发者模式；不会自动更新。更新后需在
   `chrome://extensions` 重新加载并刷新分享页；也可以点扩展图标 → 打开扩展管理页。

## 从源码构建

需要 Node.js 24.x 和 Windows PowerShell。

```powershell
# 在仓库根目录执行；不传 -NodeExe 时会从 PATH 里找 node.exe
powershell -ExecutionPolicy Bypass -File .\scripts\build.ps1 -NodeExe "C:\Program Files\nodejs\node.exe"
```

脚本会生成：

- `dist\NetdiskBridge\`：可直接运行的安装目录（含 `LICENSE`、`README.md`、`CHANGELOG.md`）
- `dist\NetdiskBridge.zip`：与 Release 附件对应的安装包

开发调试时也可以：

```powershell
node helper\helper.mjs
```

然后把仓库里的 `extension\` 文件夹作为「已解压的扩展程序」加载。

> 助手启动时会读取 `%LOCALAPPDATA%\NetdiskBridge\token.txt`，不存在就生成一个。
> 仓库里的 `extension\config.js` 只有 `__NDB_HELPER_TOKEN__` 占位符；直接加载源码
> 扩展时需要把 `HELPER_TOKEN` 改成和 `token.txt` 相同的值，或直接安装/加载
> `%LOCALAPPDATA%\NetdiskBridge\extension`。安装器会自动生成 token 并完成替换。
> 不要把真实 token 写进仓库。

## 目录结构

- `extension/`：Chrome MV3 扩展
  - `content/`：分享页面板、页面上下文桥、百度授权页自动点击
  - `lib/sites/`：百度 / 夸克 / 迅雷 / UC / 天翼 / 移动的取链接口
  - `lib/`：Cookie 捕获、DNR 请求头改写、百度 OAuth、工具函数
  - `background.js`：Service Worker
- `helper/helper.mjs`：Windows 本地 Node 加速助手
- `installer/`：安装/卸载脚本和用户说明
- `tests/`：开发用自动化测试与诊断脚本（需要本机 Chrome/Edge 和 Node）
- `scripts/build.ps1`：构建安装包

## 已验证

- 夸克公开分享：文件列表、高速下载、浏览器下载。
- UC 公开相册单张图片：高速下载、浏览器下载。
- 百度真实账号：公开分享图片通过扩展的浏览器下载完整落盘。
- 百度授权标签页、access_token 捕获、伪造 token 的失败路径。
- DNR 请求头改写（fetch 的 UA/Origin/Referer，下载请求的 UA/Referer/Cookie）。
- 本地助手 8 路 Range 下载、请求头/Cookie 传递、哈希校验；
  另模拟单分片连接中断，验证重试后哈希一致。
- 本机随机 token + Origin/CORS 校验；安装器生成的扩展能正常连接本机助手。
- 本地助手同时下载两个同名文件时自动分配不同文件名，两个文件都通过哈希校验。
- Quark 公开分享 1020 个文件的面板搜索：按文件名筛选、清除后恢复全部文件，过滤后下载索引正确。
- 天翼云盘公开分享：通过 `getShareInfoByCodeV2 + listShareDir` 列出 3 个文件；未登录时取直链正确返回需要登录。
- 移动云盘公开分享：递归列出 178 个文件（多级文件夹）；未登录时取直链正确返回需要登录。
- 天翼/移动分享页浏览器 E2E：页面注入、搜索框、天翼提取码流程、移动多级目录列表通过（公开分享，未登录）。
- 安装器、开机自启、桌面快捷方式。

## 已知限制

- 迅雷登录后的临时转存/清理、UC 非图片的登录下载尚未在真实账号上做完整回归；
  代码路径和未登录提示已验证。不同账号、地区或网盘策略可能返回不同结果。
- 百度“专用临时目录 + 下载完成后清理”、夸克/迅雷延迟清理队列已经实现，
  但还没有在真实账号上完成整套自动转存/清理回归；请先用小文件验证。
- 天翼云盘/移动云盘的分享列表已用公开链接验证，但**登录后取直链**的路径还没有在真实账号上验证；
  请先登录对应网页，再从小文件开始试。天翼使用 SSO AccessToken + MD5 签名，
  移动使用登录 Cookie + `mcloud-sign`；若服务端调整签名/请求头，需要相应更新站点模块。
- 百度 OAuth 使用公开项目里的客户端 ID；长期使用建议换成自己在百度开放平台申请的应用。
- 迅雷客户端版本、签名算法和部分接口随时可能变化，失效时需要更新 `extension/lib/sites/xunlei.js`。
- 浏览器下载和高速下载是独立入口；高速下载的文件不会出现在 Chrome 下载记录里。
- 修改 UA/Referer、绕过网盘客户端属于非官方做法，可能触发风控或接口失效；
  不承诺会员速度，请自行评估账号风险并遵守各网盘的服务条款。

## 测试

测试脚本位于 `tests/`，大多需要本机 Chrome/Edge、Node 和 `-remote-debugging-port`。
它们会使用公开分享链接和临时浏览器配置，不会使用本机真实网盘账号的 Cookie。
部分公开链接可能随时间失效，需要替换成新的测试链接。

新平台分享解析可以用纯 Node 测试：

```powershell
node tests\test-new-platforms.mjs
```

页面注入和面板解析可以使用浏览器 E2E：

```powershell
$env:EXT_DIR = "$env:LOCALAPPDATA\NetdiskBridge\extension"
node tests\extension-new-sites-test.mjs
```

使用随机 token 后，扩展 E2E 测试需要加载已安装的扩展目录而不是仓库源码目录：

```powershell
$env:EXT_DIR = "$env:LOCALAPPDATA\NetdiskBridge\extension"
node tests\extension-quark-e2e.mjs
```

本地助手测试会从 `%LOCALAPPDATA%\NetdiskBridge\token.txt` 读取 token；测试下载目录已改为
系统临时目录，测试结束后会清理。

## 隐私

- 扩展不向任何自建服务器上传文件；下载请求直接连接网盘 CDN。
- 本地助手只监听 `127.0.0.1:17568`，使用安装时生成的随机 token。
- 百度 OAuth 令牌保存在浏览器本地的 `chrome.storage.local`。
- 延迟清理队列会把 Xunlei 登录凭据临时保存在扩展本地存储中，清理完成后删除；
  这也是为什么不建议在不可信浏览器配置中使用。
- 请勿把 `extension-key.pem`、浏览器配置、cookies、各类 token 提交到仓库。

## 许可证

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0-only）**。
完整条款见 [LICENSE](LICENSE)。

- 你可以使用、修改和分发本软件，但分发修改版或通过网络向他人提供修改版功能时，
  需要遵守 AGPL 的源代码公开要求。
- 本软件按“现状”提供，不附带任何明示或默示担保；使用造成的账号、数据或法律风险
  由使用者自行承担。
- 许可证只覆盖本仓库内的代码和文档；各网盘服务、商标和第三方接口仍归其各自权利人所有。
