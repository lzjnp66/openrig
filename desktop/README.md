# OpenRig Studio Desktop (Windows `.exe`)

原生 Windows 桌面封装壳（.NET Framework 4.8 WPF + WebView2 + 进程内回环 Studio HTTP/WebSocket 服务），打包后零 Node.js 运行时依赖，内置预构建编辑器、单文件播放器 Bundle 与 13 层示例立绘工程。

## 构建

确保主仓库已完成构建（`node ./scripts/workspace-run.mjs build`），然后运行：

```cmd
desktop\build.cmd
```

输出位于 `desktop\bin\OpenRigStudio.exe`（`bin/` 已被 `.gitignore` 忽略，不提交二进制与 WebView2 运行库）。

`build.cmd` 会按以下顺序自动查找 `Microsoft.Web.WebView2.Core.dll`、`Microsoft.Web.WebView2.Wpf.dll` 与 `WebView2Loader.dll`：

1. 环境变量 `WEBVIEW2_LIB_DIR`
2. `desktop\lib\`
3. 本机缓存（如 `E:\workspace\ai-ui-tuner\desktop\lib`、`E:\workspace\penguin-wall2\lib`）
4. `%USERPROFILE%\.nuget\packages\microsoft.web.webview2\`

## 使用

- 直接双击运行 `desktop\bin\OpenRigStudio.exe`（默认自动复制并打开可写示例工程 `%LOCALAPPDATA%\OpenRigStudio\DefaultDemo`）。
- 也可传入工程目录或 `rig.json` 路径作为启动参数：
  ```cmd
  desktop\bin\OpenRigStudio.exe D:\path\to\my-rig
  ```
- 支持将工程文件夹或 `rig.json` 直接拖入窗口打开。
- 顶栏提供 **打开工程**、**示例工程**、**定位文件夹**、**刷新** 与 **调试**（WebView2 DevTools）。

## 自检

```cmd
desktop\bin\OpenRigStudio.exe --self-test
desktop\bin\OpenRigStudio.exe --smoke-webview
```

- `--self-test`：在临时目录启动进程内服务，验证 `GET /`、`GET/PUT /api/project`、`POST /api/import-bundle`、`POST /api/export?singleFile=1` 与 `/ws` RFC 6455 握手。
- `--smoke-webview`：离屏启动 WebView2，验证编辑器 `<canvas>` 与界面成功挂载。
