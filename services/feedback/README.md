# 可选反馈服务

此服务可独立部署。当前 Windows 客户端关闭自动统计与诊断上报，默认不配置反馈地址。需要手动反馈时，在安装目录的服务配置文件中将 `feedbackBaseUrl` 设为自有 HTTPS 服务根地址，重启客户端后生效。

服务使用 Python 标准库和 SQLite。`server.py` 默认监听本机回环地址。运行时通过 `POKECODE_PORT` 与 `POKECODE_DB` 指定端口和数据库文件。部署时可参考同目录的 systemd 单元，并用自己的 HTTPS 反向代理对外提供 `/health`、`/v1/usage`、`/v1/feedback` 和 `/v1/diagnostics`。为接收进程设置单独账户，并确保数据库仅服务账户和管理员可读。

统计和诊断请求采用固定字段校验。查询和汇总在部署主机本地执行，接口无需公开数据库。

```sh
python3 services/feedback/report.py /path/to/data.sqlite3 --summary
python3 services/feedback/report.py /path/to/data.sqlite3 --feedback
python3 -m unittest discover -s services/feedback -p 'test_*.py'
```
