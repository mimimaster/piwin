# Standard、Full 和官方模块

- **Standard**：编程、原生浏览器、编排、远程连接内置；以下七项可选功能默认不装。
- **Full**：同一个核心，另预装全部七项；可以单独启用或停用。
- **浏览器**：在右侧栏「＋ → 浏览器」打开，前台会话的 Agent 首次调用也能打开右栏。两版都不需要单独安装 Browser 模块。首次使用若没有 Chromium，Piwin 会准备浏览器引擎。

| 模块 | 恢复后的入口 |
| --- | --- |
| `knowledge` 知识库 | 知识空间、右侧栏「笔记」、知识库设置 |
| `study` 学习与闪卡 | 知识空间的闪卡页、右侧栏「闪卡」；普通卡片可独立于知识库使用 |
| `personalization` 个性化 | 设置 → 通用 → 桌宠；外观设置的扩展主题包 |
| `creative` 创作 | 图片/视频资料库与生成能力；实际生成仍需配置模型 |
| `health` 健康 | 设置 → 通用 → 健康；设备实时数据仍需用户配对授权 |
| `automation` 自动化 | 钩子与定时任务；原有各功能的授权和开关不变 |
| `agent-backends` 外部 Agent CLI | 第三方 Agent CLI 设置；运行具体后端仍需相应的扩展与 CLI |

**恢复模块：** 打开 Piwin「扩展市场 → 核心模块」。若已安装，可直接点击卡片或详情中的「启用」/「停用」；若未安装，打开对应核心模块卡片的详情弹窗，从同版本发布资产中下载相应的**官方签名模块包**、解压，点「选择模块包…」并选中包含 `module.manifest.json` 的文件夹（使用远端 Host 时点「输入目录」填写远端机器上的目录，不会从本机上传文件）。等任务结束后完全退出并重新打开本机 Piwin，或者重启远端 Host。安装、停用、卸载都不复制或删除历史数据。旧的裁剪版需要先更新 Piwin；只导入 Host 包无法为旧版补回界面。

从文件生成闪卡同时需要知识库和闪卡模块。独立的 Study Space 扩展仍从扩展市场安装，见[学习空间指南](./study-space.md)。Standard 里的 `kb`、`cron`、`agents` 命令在相应 Host 模块启用后可用。独立操作本地存储的旧 `notes`、`cards`、`doccards` CLI 子命令仍只随 Full 提供；Standard 用户可在恢复模块后从桌面完成对应操作。

## 发布维护

用要发版的同一代码，在隔离输出目录构建 7 个模块工件。官方 Ed25519 私钥只交给签名进程；没有签名时不要把工件作为官方资产发布。模块签名不同于 macOS App 的 Developer ID 签名和公证。

```sh
pnpm build:modules -- --version <app-version> --outdir <dedicated-empty-output-directory> --archives
```

把生成的 `piwin-module-<id>-<app-version>.tar.gz` 与该版本 App 一起单独发布；用户按需解压导入，不塞回 Standard 安装包。发版前使用隔离 Standard Host 经正式安装命令验证签名、重启后检查各模块功能可用，并确认 Browser 不依赖任何可选包。不要将测试钥匙签出的包或旧 `--allow-unsigned` 产物发布。没有发布资产的版本仍可看到模块清单，但不能从发布页安装该模块。
