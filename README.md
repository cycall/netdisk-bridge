# 网盘直下（Netdisk Bridge）

一个 Chrome MV3 扩展 + Windows 本地加速助手，用来把
**百度网盘 / 夸克网盘 / 迅雷云盘 / UC 网盘** 的分享文件直接交给
Chrome 原生下载器或本地多线程下载器，不需要安装官方网盘客户端。

> 分享页一次性授权，一键取直链；百度/夸克/迅雷部分文件会自动临时转存到你的网盘，
> 取链后默认自动清理。UC 的单张图片支持游客直链下载，其余文件按网盘要求登录。

## 功能

- 分享页右下角悬浮按钮，列出分享里的文件（支持文件夹展开）。
- 两种下载方式：
  - **浏览器**：`chrome.downloads` 交给 Chrome 官方下载器。
  - **高速**：本机 Node 助手使用多连接 Range 下载，支持断线续传/自动重试。
- 浏览器下载通过 `declarativeNetRequest` 补上网盘下载要求的 UA / Referer / Cookie。
- 百度 OAuth 授权页可自动打开、捕获回调里的 access_token；自动点击授权按钮失败时
  页面会显示提示，手动点一次即可。
- 自动临时转存和清理（百度 / 夸克 / 迅雷），不把文件经过第三方服务器。
- 下载失败时会把错误写到本机
  `%LOCALAPPDATA%\NetdiskBridge\diag.log`，方便排查。

## 快速安装（推荐）

1. 打开 [Releases](https://github.com/cycall/netdisk-bridge/releases/latest)，下载
   `NetdiskBridge.zip` 并解压。
2. 运行解压目录里的 `install.cmd`。
   安装器会把扩展和本地助手复制到 `%LOCALAPPDATA%\NetdiskBridge`，
   启动助手并设置登录自启，同时在桌面创建「打开 Chrome 扩展页」等快捷方式。
3. 在 Chrome 打开 `chrome://extensions/`，打开「开发者模式」，
   点「加载已解压的扩展程序」，选择：
   `%LOCALAPPDATA%\NetdiskBridge\extension`
4. 打开任意支持的分享页，点右下角「网盘直下」。

安装包自带 Windows 版 Node 助手，不需要另外安装 Node.js。

> Chrome 稳定版不允许命令行静默加载扩展，第 3 步需要手动点一次，仅做一次。

## 使用

- **百度**：首次下载会打开百度授权标签页，点一次「授权/同意」即可；之后会记住令牌。
- **夸克**：公开分享的图片可以直接下载；其他文件按网盘要求登录。
- **UC**：单张图片支持游客直链；普通文件需要在页面登录 UC 账号。
- **迅雷**：普通文件需要先登录，然后自动临时转存到你的网盘、取直链、下载并清理；
  如果提示需要登录，先在当前网页登录再点面板里的刷新。
- 文件很多时会只列出前面的部分；可以在页面中进入文件夹后用「读取当前页」。

## 从源码构建

需要 Node.js 24.x 和 Windows PowerShell。

```powershell
# 在仓库根目录执行；不传 -NodeExe 时会从 PATH 里找 node.exe
powershell -ExecutionPolicy Bypass -File .\scripts\build.ps1 -NodeExe "C:\Program Files\nodejs\node.exe"
```

脚本会生成：

- `dist\NetdiskBridge\`：可直接运行的安装目录
- `dist\NetdiskBridge.zip`：与 Release 附件对应的安装包

开发调试时也可以：

```powershell
node helper\helper.mjs
```

然后把仓库里的 `extension\` 文件夹作为「已解压的扩展程序」加载。

> `extension\config.js` 里的 `HELPER_TOKEN` 和 `helper\helper.mjs` 里的 `TOKEN`
> 必须一致。当前仓库里的 token 是本地回环使用的共享值，不是任何云端密钥；
> 如需更高安全级别，可在本地构建前同时替换两处。

## 目录结构

- `extension/`：Chrome MV3 扩展
  - `content/`：分享页面板、页面上下文桥、百度授权页自动点击
  - `lib/sites/`：百度 / 夸克 / 迅雷 / UC 的取链接口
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
- 安装器、开机自启、桌面快捷方式。

## 已知限制

- 迅雷登录后的临时转存/清理、UC 非图片的登录下载还没有在真实账号上做完整回归；
  代码路径和未登录提示已验证。不同账号、地区或网盘策略可能返回不同结果。
- 百度 OAuth 使用公开项目里的客户端 ID；长期使用建议换成自己在百度开放平台申请的应用。
- 迅雷客户端版本、签名算法和部分接口随时可能变化，失效时需要更新 `extension/lib/sites/xunlei.js`。
- 浏览器下载和高速下载是独立入口；高速下载的文件不会出现在 Chrome 下载记录里。
- 修改 UA/Referer、绕过网盘客户端属于非官方做法，可能触发风控或接口失效；
  不承诺会员速度，请自行评估账号风险并遵守各网盘的服务条款。
- 项目没有附带开源许可证；如果要公开给别人复用，建议先补充 LICENSE。

## 测试

测试脚本位于 `tests/`，大多需要本机 Chrome/Edge、Node 和 `-remote-debugging-port`。
它们会使用公开分享链接和临时浏览器配置，不会使用本机真实网盘账号的 Cookie。
部分公开链接可能随时间失效，需要替换成新的测试链接。

## 隐私

- 扩展不向任何自建服务器上传文件；下载请求直接连接网盘 CDN。
- 本地助手只监听 `127.0.0.1:17568`。
- 百度 OAuth 令牌保存在浏览器本地的 `chrome.storage.local`。
- 请勿把 `extension-key.pem`、浏览器配置、cookies、各类 token 提交到仓库。
