# PokeCode 图标与素材

- `pokecode-shortcut.svg` 是通用启动图标的矢量母版。字母 P 上紫下橙，竖笔右倾 7°，中缝保持水平，中心为橙色球扣。桌面快捷方式、程序、安装器、选择窗口及 Android 客户端共用此标识。
- `pokecode-shortcut.png` 为 1024 × 1024 透明 PNG。Windows 的 `pokecode-shortcut.ico` 包含 16、20、24、32、40、48、64、128、256 像素九种尺寸。
- `claude-shortcut.ico` 和 `antigravity-shortcut.ico` 分别用于两个工作台的窗口和托盘，方便在任务栏区分。
- `selector-light.png` 和 [深色插画](../readme/pokecode-dark.png) 用于启动页。插画来源说明见 [项目说明](../../README.md#开发与许可)。

## 重新生成桌面图标

项目已包含生成好的资源。改动 SVG 后，在安装了 Node.js、Puppeteer 和兼容 Chromium 的环境中运行 `node tools/build_shortcut_icon.cjs`，再重新编译客户端。16、20、24、32 像素帧单独对齐中缝和球扣，依赖母版的 `cap`、`stem`、`hub` 标识。

## 素材说明

Claude 星芒来自 [Claude 官网 SVG](https://claude.com/icon.svg)，标志归 Anthropic 所有。红白球的造型参考宝可梦系列精灵球。Antigravity 图标出处见 `ANTIGRAVITY-SOURCE.txt`。第三方标志不包含在代码许可内。

- `clawd-laptop.webm` 为 Claude 官方客户端 6.28899.6 随附的 `images/install-hub/clawd-laptop.webm` 原始素材，用于连接准备态，版权属于 Anthropic。
- 设置齿轮使用 [Lucide settings](https://github.com/lucide-icons/lucide/blob/main/icons/settings.svg) 的原始路径，许可见 `LUCIDE-LICENSE.txt`。
