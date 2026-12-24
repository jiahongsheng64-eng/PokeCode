"""Check the actual desktop payload before either installer is assembled."""
from pathlib import Path


def verify_gateway_bundle(pages, core):
    root = Path(__file__).resolve().parents[1]
    for name in ('index.html', 'tray.html'):
        if (pages / name).read_bytes() != (root / 'web' / name).read_bytes():
            raise ValueError(f'界面入口文件与发布源码不一致：{name}')
    bundle = core.read_bytes()
    if (root/'src/PokeCode.Core/Remote/desktop_install.py').read_bytes() not in bundle:
        raise ValueError('H.264 桌面安装模块未正确内嵌。')
    for name in ('server.py', 'device_bridge.py', 'desktop_status.py', 'claude_usage.py',
                 'workbench_api.py', 'workbench_store.py', 'workbench_files.py',
                 'workbench_actions.py','workbench_workspace.py','workbench_checkpoints.py','workbench_tasks.py','workbench_usage.py','workbench_cloudcli.py','workbench_replication.py','claude_accounts.py','claude_account_runtime.mjs','claude_session_runtime.mjs','cli_session_patch.py','antigravity_runtime.py','antigravity_backend.py','antigravity_management.py'):
        if (root / 'tools' / 'desktop-api' / name).read_bytes() not in bundle:
            raise ValueError(f'网关后端组件未正确内嵌：{name}')
    for name in ('workbench.js', 'workbench-model.js', 'workbench-controls.js', 'workbench.css', 'workbench-reference.css', 'workbench-tools.js', 'workbench-tools.css', 'workbench-servers.js', 'workbench-servers.css', 'workbench-environments.js', 'workbench-environments.css', 'workbench-management.js', 'workbench-management.css', 'workbench-settings.js', 'workbench-settings.css', 'workbench-accounts.js', 'workbench-accounts.css', 'workbench-interrupt.css', 'workbench-files.js', 'workbench-files.css', 'vendor/file-preview/prism-preview.js', 'vendor/file-preview/markdown-it.min.js', 'vendor/file-preview/LICENSES.txt'):
        if (pages / name).read_bytes() != (root / 'web' / name).read_bytes():
            raise ValueError(f'工作台界面组件与发布源码不一致：{name}')
    for name in ('workbench-output-model.js','workbench-markdown.js','workbench-output.js','workbench-output.css','workbench-chrome.css'):
        if (pages/name).read_bytes()!=(root/'web'/name).read_bytes():
            raise ValueError(f'输出组件与发布源码不一致：{name}')
    for path in (root/'web/vendor/output').rglob('*'):
        if path.is_file() and (pages/'vendor/output'/path.relative_to(root/'web/vendor/output')).read_bytes()!=path.read_bytes():
            raise ValueError(f'离线输出依赖不一致：{path.name}')
    for name in ('executor-start.html','executor-start.js','executor-start.css','workbench-project-icons.js','workbench-project-icons.css','workbench-client-features.js','workbench-client-features.css','workbench-rail.js','workbench-rail.css','workbench-session.js','workbench-slash.js','workbench-slash.css','workbench-archive.js','workbench-archive.css','workbench-history-cache.js','workbench-sync.js','workbench-queue.js','workbench-attachments.js','workbench-pane.js','workbench-pane.css','workbench-typography.css','workbench-controls.css','workbench-home.css','workbench-appearance.js','workbench-appearance.css','workbench-usage.js','workbench-usage.css'):
        if (pages / name).read_bytes() != (root / 'web' / name).read_bytes():
            raise ValueError(f'右侧标签页组件与发布源码不一致：{name}')
    if (pages.parent / 'assets/icons/claude-welcome.svg').read_bytes() != (root / 'assets/icons/claude-welcome.svg').read_bytes():
        raise ValueError('欢迎页图标与发布源码不一致。')
    if (pages.parent/'assets/icons/antigravity.svg').read_bytes() != (root/'assets/icons/antigravity.svg').read_bytes():raise ValueError('Antigravity图标与源码不一致。')
    for name in ('clawd-laptop.webm','LUCIDE-LICENSE.txt'):
        if (pages.parent/'assets/icons'/name).read_bytes() != (root/'assets/icons'/name).read_bytes():
            raise ValueError('准备页素材与发布源码不一致：'+name)
    for name in ('workbench-antigravity.js','workbench-antigravity.css'):
        if (pages/name).read_bytes() != (root/'web'/name).read_bytes():raise ValueError('AGY管理资源与源码不一致：'+name)
