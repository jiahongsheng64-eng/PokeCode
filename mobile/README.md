# PokeCode · Android 配套客户端

Android 9 及以上，使用支持现代 JavaScript 的 Android System WebView。客户端是原生 Android 容器和随包分发的离线界面。相机扫码、证书验证、HTTP 请求和密钥保存由 Java 负责。会话事件使用桌面同一份 workbench-output-model.js 解析。

手机不向模型服务直接发送请求。电脑在当前已连接的工作台上处理请求，使用授权时的服务器以及各会话原有的模型、账号与权限。只允许访问会话相关操作，不提供任意桌面 RPC 转发。

## 可选的 VPS 中继

在个人服务器上使用，限单台已配对的电脑。要求 VPS 本机拥有指定 IPv4，已启用 UFW、systemd 和仅回环的 SSH 远程端口转发，桌面已有验证过主机指纹的服务器连接，且用户可绑定回环特权端口。先确认服务及端口无冲突。执行 `sh mobile/setup-relay.sh "$PUBLIC_IPV4"` 会安装 safecode-phone.socket 和配套服务，仅在该地址放行 TCP 38762。系统代理只连接同机回环的 987 端口，不能选择其他目标。

桌面安装目录下的 mobile-relay.txt 只写此 IPv4，须与实际配对的 SSH 主机相同。构建 Android 时为 build.ps1 额外传入 `-RelayAddress $publicIPv4`，不传则只直连。此地址包含在个人版安装包里，勿公开分发。桌面使用独立 SSH 连接承载手机请求，校验当前工作台已连接服务器的主机指纹。只有配对完成后才建立回连。外网不能发起初次配对。

切换网络后，先核对会话标题下方的线路，再核对消息和工具状态。正常情况下，回到 Wi-Fi 会立即尝试直连，系统无网络切换通知时会在后续请求中约每 15 秒重试。公网入口要求同一张电脑证书和原手机令牌。中继服务器能看到连接时间和流量等元数据。

完全停用时先关闭桌面中继，再停用 safecode-phone.socket 和 safecode-phone.service，撤销安装脚本添加的那条 UFW 规则。保留其他业务规则和 SSH 配置。

## 构建

使用 Windows、PowerShell 7、JDK 17、Android SDK Platform 35、Build Tools 35.0.0、Maven Central 的 com.google.zxing:core:3.5.3。设置 JAVA_HOME，准备仓库外的签名库和构建输出目录。通过进程环境变量 SC_SIGN_PASS 提供密码，签名库及私钥密码应一致。更新时保持包名与签名证书不变并递增 versionCode。

```powershell
./mobile/build.ps1 -Output $out -BuildTools $tools -AndroidJar $androidJar -Zxing $zxingJar -KeyStore $store -KeyAlias $keyAlias
```

构建脚本复制图标与共享事件模块，使用 D8、AAPT2、zipalign 打包，并在签名验证通过后输出 PokeCode.apk。Windows 客户端需带上 QRCoder、对应的依赖清单和 Web 设置资源。ZXing Core 使用 Apache License 2.0，QRCoder 使用 MIT 协议。仅供个人使用，分发前检查上游许可和图标使用权。

## 验收

1. 打开电脑配对页，确认二维码过期后不能继续配对、不同设备不能接管待确认请求。拒绝配对后应关闭监听。
2. 仅查看授权下检查项目和历史读取，确认不能发送、停止或新建。电脑切到其他服务器后手机不能读取其对话。
3. 允许操作时先选测试项目，检查发送、工具卡片、停止及队列。断线时核对原请求编号的送达状态，不主动重发。
4. 电脑重启并重新打开 Claude Code 后检查原配对。电脑解绑后旧手机不得再访问。

本版不含独立文件管理器、远程桌面、后台系统推送或离线历史数据库。手机后台不轮询，回来后按事件游标补读。切换对话会重新获取对应记录，长会话首次加载可能需要等待。
