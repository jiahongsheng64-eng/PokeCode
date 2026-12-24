# PokeCode Gateway · Ubuntu 工作台 API

Windows 客户端经 SSH 隧道连接服务器上的工作台服务。每台 VPS 分别保存设备绑定、项目、聊天和执行状态。首次连接时核对 SSH 主机身份，工作台请求继续校验 TLS 证书与设备身份。

## 请求处理

| 模块 | 职责 |
| --- | --- |
| [server.py](server.py) · [device_bridge.py](device_bridge.py) | 接受连接，处理个人设备绑定，将工作台请求交给对应入口 |
| [workbench_api.py](workbench_api.py) · [workbench_actions.py](workbench_actions.py) | 认证请求，处理会话操作和事件读取 |
| [workbench_store.py](workbench_store.py) | 在 SQLite 中保存线程、轮次与事件，按游标返回增量数据 |
| [workbench_cloudcli.py](workbench_cloudcli.py) · [claude_accounts.py](claude_accounts.py) | 读取 Claude 原生历史、补读主动回复、管理账号 |
| [antigravity_backend.py](antigravity_backend.py) · [antigravity_runtime.py](antigravity_runtime.py) | 启动 Antigravity ACP 进程并管理会话 |
| [workbench_tasks.py](workbench_tasks.py) · [workbench_usage.py](workbench_usage.py) | 跟踪任务状态，统计调用与 Token 用量 |
| [desktop_status.py](desktop_status.py) | 提供上下文、订阅和执行进程状态 |

## 同步与恢复

工作台事件用于界面回放。原生会话标识和执行器记录用于续聊。重新连接时先补齐已保存的事件，读取历史的请求不能重复发起模型调用。排查消息缺失时，先确认服务器、设备、会话和执行器一致，再核对原生记录、工作台事件序号及客户端游标。

## 发布检查

1. 增删模块时核对 [安装清单](../../src/PokeCode.Core/Remote/agent.py) 中的 `API_FILES`、[安装脚本](install.sh) 和 [网关文件映射](../../personal/version.json)。
2. 用演示项目验证工作台消息同步、历史补读和用量统计。在 Ubuntu 上额外验证执行器、设备隔离和断线恢复。
3. 用 `python -B deploy/package_gateway.py --output "$OUTPUT_DIR/gateway.tar.gz"` 生成覆盖包，提前将 `OUTPUT_DIR` 设为仓库外的目录。打包不会更新在线服务。部署前检查运行中的轮次和后台任务。
