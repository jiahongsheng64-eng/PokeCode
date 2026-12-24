<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/pokecode-dark.png">
  <img src="assets/readme/pokecode-light.png" alt="PokeCode — One workspace. Many agents." width="100%">
</picture>

# PokeCode

**在 Windows 上使用 Claude Code 和 Antigravity，管理多台 Ubuntu 服务器上的开发项目。**

从项目列表打开上次的对话，在右侧跟进子智能体和后台任务，直接对照 Git 差异检查改动。离开电脑后，也可以用配对的 Android 手机查看进度。

[界面预览](#界面预览) · [主要功能](#主要功能) · [快速开始](#快速开始) · [手机配对](mobile/README.md) · [常见问题](#常见问题)

## 界面预览

同一个示例任务「给订单列表加上 CSV 导出」，分别在两个工作台中展示。截图使用演示数据，点击可查看原图。

**Claude Code · 跟进并行任务**<br>
右侧列出正在检查筛选条件、空列表和大文件下载的三个子智能体，以及回归测试的运行时间。

[![Claude Code 浅色工作台与后台任务面板](assets/readme/claude-tasks.png)](assets/readme/claude-tasks.png)

**Antigravity · 审阅代码改动**<br>
在对话旁展开 Git 差异，核对导出逻辑是否沿用了列表的筛选条件。

[![Antigravity 深色工作台与 Git 差异视图](assets/readme/antigravity-diff.png)](assets/readme/antigravity-diff.png)

## 主要功能

| 功能 | 可以做什么 |
| --- | --- |
| 多服务器 | 保持多台 VPS 在线，切换项目时保留其他服务器的连接。 |
| 会话管理 | 按项目搜索、分支和归档对话，重连后自动补读已保存的消息。 |
| 后台任务 | 查看 Claude 子智能体、长时间运行的命令和已结束的任务。短命令留在对话里。 |
| 文件与代码 | 放大图片、预览文件，在侧栏切换执行记录和 Git 差异。 |
| 账号与用量 | 管理 Claude 账号，分别查看订阅额度和工作台统计的 Token 用量。 |
| 远程环境 | 使用 SSH 终端、远程桌面和目录挂载，按需授权本机访问。 |

## 快速开始

已有 Windows 客户端可直接打开 `PokeCode.exe`。从源码运行请先准备 Windows x64、.NET 10 SDK 和 WebView2 Runtime。

### 从源码启动

在仓库根目录打开 PowerShell。以下命令将构建文件放在仓库旁的 `PokeCode-build` 目录。

```powershell
$out = Join-Path (Split-Path -Parent $PWD.Path) 'PokeCode-build'
dotnet publish src/PokeCode.Desktop -c Release -r win-x64 --self-contained false --artifacts-path "$out/artifacts" -o "$out/client"
if ($LASTEXITCODE -eq 0) { & "$out/client/PokeCode.exe" }
```

### 连接第一个项目

1. **选择工作台**　打开 Claude Code 或 Antigravity。
2. **添加服务器**　准备一台可通过 SSH 登录的 Ubuntu VPS，核对主机指纹。首次部署需要有安装权限的账户。
3. **登录执行器**　按界面提示完成远端环境配置，登录对应的模型账号。
4. **选择项目**　确认服务器和目录，试着发出第一条请求。

> 帮我找到项目入口，列出本地启动和运行测试的命令。先不要修改文件。

## 常见问题

**切换服务器会打断其他任务吗？**<br>
切换视图会保留其他服务器的连接。断网或退出客户端后，任务能否继续取决于远端进程。重连会补读已保存的结果，不会自动重发上一条请求。

**手机可以独立运行吗？**<br>
手机需要连接已配对的电脑。保持电脑在线并运行 PokeCode，在「设置 → 手机连接」生成配对码。详见 [Android 使用说明](mobile/README.md)。

**两个工作台的功能完全相同吗？**<br>
项目导航、会话和文件预览共用一套界面。可选模型、思考强度、账号和任务控制取决于各自执行器的支持情况。

## 开发与许可

[Windows 客户端](src/PokeCode.Desktop/) · [工作台界面](web/) · [Ubuntu 网关](tools/desktop-api/README.md) · [Android 客户端](mobile/) · [第三方组件](third_party/THIRD_PARTY_NOTICES.md)

代码采用 [MIT 许可证](LICENSE)。[浅色横幅](assets/readme/pokecode-light.png) 和 [深色横幅](assets/readme/pokecode-dark.png) 为 AI 插画，橙发角色参考了 ZipZipPipe 的 [Claude 拟人设定](https://selinlee.github.io/ai-moe-atlas/en/characters/zipzippipe-claude/)。参考作品标注了署名和非商业使用条件。插画和第三方标志不包含在代码许可中。
