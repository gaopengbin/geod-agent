# Windows 本机 Codex 通信

GeoD 的桌面进程通过标准输入输出连接每个会话的本机宿主，宿主通过标准输入输出启动 Codex app-server。模型请求走反向的 Responses WebSocket，随后由桌面端访问配置的模型网关。检查故障时要分开看这三段。

## Windows 随包引擎

- 使用项目锁定的 Codex 0.159.2，传输版本为 `geod-ipc-v1`。宿主在启动子进程前创建独立的 Windows 命名管道。只有 `ws://127.0.0.1:0/geod-ipc-v1/responses` 这个内部标记会走管道。端口 0 不用于监听或拨号。
- 运行时沿用网络许可检查、Bearer 校验、WebSocket 升级和 Responses 事件格式。随机管道标识只传给本次子进程，不写入对话配置和日志。不同宿主各自持有密钥、管道和上下文前缀。工具策略继续用独立的认证管道。
- Windows 随包模式下，普通模型请求不创建 TCP 监听器。使用 HTTP MCP 钩子等功能时可能创建回环监听器，该监听器拒绝模型请求。其他平台和外接的原版 Codex 使用原有回环传输。
- 预热帧只在宿主内应答。管道连接失败、升级被拒绝或回执丢失时禁止切到 HTTP 重发。请求和流的重试次数均为 0。任何一种模式都保留同一轮跨连接重复提交保护。

## 准备运行时

在 Windows x64 构建工作区执行 `python -X utf8 scripts/prepare-codex-runtime.py`。已验收的本地引擎按 SHA-256 复用。没有匹配的引擎时，先用 Rust 1.95.0 MSVC、Git、CMake 及 Windows SDK 构建。构建目录可通过本次进程的 `GEOD_CODEX_BUILD_ROOT` 指向项目所在盘的短路径，避免 Git 依赖路径过长。不会修改系统 Cargo 或代理设置。

源码归档、提交、工具链、补丁、应用后的两个源码文件、依赖锁和打包用的可执行文件均需与 `vendor/codex-runtime-0.159.2-windows-x64.json` 一致。上游标签的工作区版本是 0.159.2，锁文件里的工作区版本仍是 0.0.0。脚本只同步这些版本号，然后校验整个锁文件。构建脚本使用固定的 `code` 源码子目录和 `b` 产物子目录。复用源码前会和重新解包、打补丁的内容逐文件比对，遇到不同的工作副本会停止，请指定新的空构建目录。下载依赖后使用 `--locked --offline` 编译。原版辅助程序和许可证沿用原有校验。

升级时，先在隔离工作目录运行 `python -X utf8 scripts/build_codex_ipc.py` 生成候选。工具链或构建环境变化可能影响二进制摘要。核对来源和构建差异并验收后才能更新可执行文件的固定摘要。生成的组件清单由桌面端构建时固定，安装包和应用更新必须配对。不要替换系统或个人安装的 Codex。

## 验收

在 `apps/geod-agent-desktop` 目录下执行完整并行回归。

```powershell
$env:GEOD_CODEX_EXE = (Resolve-Path -LiteralPath .\src-tauri\resources\codex\codex.exe).Path
$env:GEOD_REQUIRE_CODEX_IPC = "1"
node --test --test-concurrency=3 --test-reporter=spec test/*.test.mjs
```

`GEOD_REQUIRE_CODEX_IPC` 只供测试检查前置条件。缺少配套二进制时不能把跳过的真实引擎测试算作通过。

1. 检查管道授权、错误路由、跨会话隔离、连续多轮和工具断点恢复。
2. 故障注入分别阻断协议升级、在模型提交后断开连接。前者不得产生模型请求，后者只允许一条请求，并应标明结果待核对。两种情形均不得发起工具副作用。
3. 独立验收时，在隔离工作区用真实模型同时发起两项下载。分别核对会话归属、审批哈希、任务时间重叠、缓存瓦片和最终文件，不能只看对话文字。

`CODEX_BRIDGE_UNAVAILABLE` 表示本轮尚未提交，用户可以重新打开会话后继续。`CODEX_BRIDGE_PENDING` 表示桌面端已接收请求但结果尚待核对，应按生成记录查询。`CODEX_BRIDGE_INTERRUPTED` 表示本机链路中断，先检查本轮和工具记录。已有更具体的网关终态时保留原错误。
