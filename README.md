<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/pokecode-dark.png">
  <img src="assets/readme/pokecode-light.png" alt="PokeCode — One workspace. Many agents." width="100%">
</picture>

# PokeCode

**在 Windows 桌面用 Claude Code，让它在你的 Ubuntu VPS 上运行。**

PokeCode 是一款连接自有 VPS 的桌面编程工作台。跟着引导在服务器上配置一次 Claude Code，之后打开 Windows 客户端，选中项目就能接着聊、改代码、看测试结果。日常使用无需在 Windows 上安装 Claude Code，也不用每次都登录 SSH 终端找回上次的会话。

**代码放哪儿，由你选。** 打开项目时，选择「本机」或「云端服务器」即可。

| 代码位置 | 适合的场景 | 文件和命令在哪里处理 |
| --- | --- | --- |
| **本机** | 继续用 Windows 上的编辑器和调试工具 | 授权后，远端 Claude Code 可以读写本机文件、调用本机命令。项目可以留在原目录。 |
| **云端服务器** | 项目依赖 Linux，或希望把构建和测试留在 VPS 上 | Claude Code 直接在 VPS 的项目目录工作。Windows 无需再装一套项目依赖。 |

工作台也支持 Antigravity。你可以同时连接多台 VPS，在一个窗口里切换项目、查看后台任务和审阅代码差异。

[快速开始](#快速开始) · [界面预览](#界面预览) · [主要功能](#主要功能) · [常见问题](#常见问题) · [手机配对](mobile/README.md)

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

准备一台 Windows x64 电脑、一台可以通过 SSH 登录且有安装权限的 Ubuntu VPS，以及可使用 Claude Code 的账号。VPS 需要能访问安装源和模型服务。

已有客户端可直接打开 `PokeCode.exe`，选择 **Claude Code**。从源码启动的步骤见下方。

<details>
<summary>从源码启动 Windows 客户端</summary>

先安装 .NET 10 SDK 和 WebView2 Runtime。

在仓库根目录打开 PowerShell。以下命令将构建文件放在仓库旁的 `PokeCode-build` 目录。

```powershell
$out = Join-Path (Split-Path -Parent $PWD.Path) 'PokeCode-build'
dotnet publish src/PokeCode.Desktop -c Release -r win-x64 --self-contained false --artifacts-path "$out/artifacts" -o "$out/client"
if ($LASTEXITCODE -eq 0) { & "$out/client/PokeCode.exe" }
```

</details>

### 第一次连接

1. **添加服务器**　填写 VPS 的 SSH 连接信息，对照服务器提供的主机指纹确认身份。
2. **准备环境**　在「完成工作空间设置」中点击「准备环境」，由 PokeCode 在 VPS 上安装并配置所需组件。
3. **登录 Claude Code**　按提示打开云端桌面，在工作用户的终端中运行界面提供的登录命令，用云端浏览器完成授权。回到 PokeCode，点击「重新检查」。
4. **连接并选择项目**　按提示完成连接，在「代码位置」选择「本机」或「云端服务器」，再选项目目录。

> **本机访问权限**　如果出现「允许此服务器访问本机」，授权后该服务器可以访问 Windows 上的文件、命令行和开发环境。请只授权给你信任的服务器。

第一次对话可以先让 Claude 确认工作目录和运行环境。

> 请告诉我当前项目的根目录、运行环境和测试命令。只检查，不要修改文件。

## 常见问题

**每次打开都要重新配置环境吗？**<br>
同一台 VPS 会保留已安装的工具和会话记录。只要服务正常、登录仍然有效，重新连接后就可以继续。换到新 VPS 时，需要为它单独准备环境并登录。

**选择本机项目，代码会离开电脑吗？**<br>
无需先把整个仓库复制到 VPS。Claude Code 运行在 VPS 上，任务中读取的文件内容、命令输出和你发送的附件会传到远端，并可能作为上下文发送给模型服务。

**切换服务器会打断其他任务吗？**<br>
切换视图会保留其他服务器的连接。断网或退出客户端后，任务能否继续取决于远端进程。重连会补读已保存的结果，不会自动重发上一条请求。

**手机可以独立运行吗？**<br>
手机需要连接已配对的电脑。保持电脑在线并运行 PokeCode，在「设置 → 手机连接」生成配对码。详见 [Android 使用说明](mobile/README.md)。

**两个工作台的功能完全相同吗？**<br>
项目导航、会话和文件预览共用一套界面。可选模型、思考强度、账号和任务控制取决于各自执行器的支持情况。

## 开发与许可

[Windows 客户端](src/PokeCode.Desktop/) · [工作台界面](web/) · [Ubuntu 网关](tools/desktop-api/README.md) · [Android 客户端](mobile/) · [第三方组件](third_party/THIRD_PARTY_NOTICES.md)

代码采用 [MIT 许可证](LICENSE)。[浅色横幅](assets/readme/pokecode-light.png) 和 [深色横幅](assets/readme/pokecode-dark.png) 为 AI 插画，橙发角色参考了 ZipZipPipe 的 [Claude 拟人设定](https://selinlee.github.io/ai-moe-atlas/en/characters/zipzippipe-claude/)。参考作品标注了署名和非商业使用条件。插画和第三方标志不包含在代码许可中。
