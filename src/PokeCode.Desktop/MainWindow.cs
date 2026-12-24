using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;
using PokeCode.Core;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;

namespace PokeCode.Desktop;

public sealed partial class MainWindow : Window
{
    private readonly WebView2 browser = new();
    private MobileHost? mobile;
    private readonly WindowsClients clients = new();
    private readonly WorkbenchLocalFiles localFiles = new();
    private readonly ClientServices services;
    private readonly ClientPreferences preferences;
    private int maintenanceOperations;
    private readonly CancellationTokenSource lifetime = new();
    private SshSession? session;
    private CancellationTokenSource? connecting;
    private bool connectionPending;
    private (string Token,HostKeyInfo Key)? pendingHostTrust;
    private readonly object logLock=new();
    private readonly Queue<(string Step,string Line)> logQueue=new();
    private readonly Dictionary<string,DiagnosticTrace> diagnosticTraces=new();
    private CancellationTokenSource? browsing;
    private readonly System.Windows.Threading.DispatcherTimer logTimer=new(){Interval=TimeSpan.FromMilliseconds(120)};
    private string activeStep = "";
    private bool deploying;
    private bool closingApproved;
    private bool exitRequested,exitInProgress;
    private MountTray? mountTray;
    private DesktopKeyAccess? keyAccess;
    private WindowsHostControl? hostControl;
    private string? acceptanceFingerprint;
    private readonly string[] arguments;
    private readonly ConnectionSettings? supportSettings;
    private readonly string? supportFingerprint;
    private bool IsAcceptance=>arguments.Length>=3&&(arguments[0]=="--acceptance"||arguments[0]=="--services-acceptance"||arguments[0]=="--connection-acceptance"||arguments[0]=="--maintenance-acceptance"||arguments[0]=="--ip-acceptance");
    private bool CanReportDiagnostics=>!IsAcceptance;
    private readonly string dataDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SafeCode");
    private readonly string sharedDataDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode");
    internal string Executor { get; }
    private string ConnectionStateDirectory=>Executor=="antigravity"?sharedDataDirectory:dataDirectory;
    public MainWindow(string[] arguments)
    {
        this.arguments=arguments;
        Executor=arguments.Length==2&&arguments[0]=="--executor"&&App.ValidExecutor(arguments[1])?arguments[1]:"claude";
        if(Executor=="antigravity")dataDirectory=Path.Combine(sharedDataDirectory,"executors","antigravity");
        if(arguments.Contains("--acceptance")||arguments.Contains("--services-acceptance"))dataDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode-Acceptance");
        if(arguments.Contains("--connection-acceptance")){dataDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode-Connection-Acceptance");LocalSecrets.DirectoryOverride=dataDirectory;}
        if(arguments.Contains("--maintenance-acceptance")){
            using var testConfig=JsonDocument.Parse(File.ReadAllText(arguments[1]));var target=testConfig.RootElement;supportSettings=LocalSecrets.Load();
            if(supportSettings==null||supportSettings.Host!=target.GetProperty("allowedHost").GetString()||!target.GetProperty("allowMaintenance").GetBoolean())throw new InvalidOperationException("维护验收需要明确指定已授权的测试目标。");
            supportFingerprint=new HostTrustStore(dataDirectory).Describe(supportSettings.Host,supportSettings.Port,"").PreviousFingerprint;
            if(string.IsNullOrEmpty(supportFingerprint)||supportFingerprint!=target.GetProperty("expectedFingerprint").GetString())throw new InvalidOperationException("验收目标指纹未匹配已确认记录。");
            dataDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode-Maintenance-Acceptance");LocalSecrets.DirectoryOverride=dataDirectory;
        }
        if(arguments.Length>=1&&arguments[0] is "--ip-acceptance" or "--ip-manual")
        {
            dataDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode-IP-Acceptance");LocalSecrets.DirectoryOverride=dataDirectory;
            if(arguments[0]=="--ip-acceptance")
            {
                using var cfg=JsonDocument.Parse(File.ReadAllText(arguments[1]));
                if(!cfg.RootElement.GetProperty("allowNetworkChanges").GetBoolean()||cfg.RootElement.GetProperty("host").GetString()!=cfg.RootElement.GetProperty("ingressIp").GetString())throw new InvalidOperationException("IP 验收需要明确授权并指定目标入口。");
                acceptanceFingerprint=cfg.RootElement.GetProperty("fingerprint").GetString();
            }
        }
        services=new ClientServices(dataDirectory);preferences=new ClientPreferences(ConnectionStateDirectory);
        clients.ResizePreferences=new RdpResizePreferences(dataDirectory);
        if(CanReportDiagnostics)clients.DisplayOperationCompleted=error=>
        {
            var trace=services.BeginDiagnostic("desktop_display");
            if(trace!=null)_=services.SendDiagnosticAsync(trace,error,lifetime.Token);
        };
        Title = Executor=="antigravity"?"PokeCode · Antigravity":"PokeCode · Claude Code"; Width = IsAcceptance?360:1320; Height = IsAcceptance?536:860;
        UseLayoutRounding = SnapsToDevicePixels = true;
        MinWidth = IsAcceptance?360:WindowSizingRules.MinimumWidth; MinHeight = IsAcceptance?500:WindowSizingRules.MinimumHeight; WindowStartupLocation = WindowStartupLocation.CenterScreen;
        WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.CanResize;
        Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri(Executor=="antigravity"?"pack://application:,,,/Icons/antigravity-shortcut.ico":"pack://application:,,,/Icons/claude-shortcut.ico"));
        // Remove the native caption strip as well as the HTML caption; keep edge resizing.
        System.Windows.Shell.WindowChrome.SetWindowChrome(this, new System.Windows.Shell.WindowChrome
        {
            // A DWM frame avoids the rectangular window region that suppresses native rounding.
            CaptionHeight = 0, ResizeBorderThickness = new Thickness(6), GlassFrameThickness = new Thickness(0),
            CornerRadius = new CornerRadius(0), UseAeroCaptionButtons = false, NonClientFrameEdges = System.Windows.Shell.NonClientFrameEdges.None
        });
        ConfigureWindowSizing();
        SourceInitialized += (_, _) => ApplyWindowCorners();
        StateChanged += (_, _) => ApplyWindowCorners();
        logTimer.Tick+=async(_,_)=>await FlushLogsAsync();logTimer.Start();
        void PowerChanged(object sender,PowerModeChangedEventArgs args)
        {
            if(args.Mode is PowerModes.Suspend or PowerModes.Resume)
            {
                _=Dispatcher.InvokeAsync(()=>{
                    session?.InvalidateHostVerification();keyAccess?.ResetTransports();
                    foreach(var value in serverRuntimes.Values)
                    {
                        value.Session?.InvalidateHostVerification();value.Access?.ResetTransports();
                        if(args.Mode==PowerModes.Resume&&value.AutoRestore&&!value.ManuallyDisconnected){value.RetryAfter=0;value.WatchFailures=0;}
                    }
                    if(args.Mode==PowerModes.Resume)WarmSavedServers();
                });
            }
        }
        SystemEvents.PowerModeChanged+=PowerChanged;
        Closed+=(_,_)=>SystemEvents.PowerModeChanged-=PowerChanged;
        Loaded += async (_, _) => await InitializeAsync();
        if(!IsAcceptance)
        {
            keyAccess=new DesktopKeyAccess(dataDirectory,LocalSecrets.Protect,LocalSecrets.Unprotect,diagnostics:CanReportDiagnostics?services:null){Executor=Executor};
            mountTray=new MountTray(this,()=>session?.GetMountStatus()??new(0,"idle","未挂载目录",0,0,0,0,0),ShowMainWindow,ReconnectMountsFromTrayAsync,()=>{exitRequested=true;Close();},PublishMountStatus,TrayStatus,dataDirectory,()=>((App)Application.Current).ShowExecutorSelector());
            OutputPreferences(JsonSerializer.SerializeToElement(new{}));
        }
        Closing += async (_, e) =>
        {
            if(!closingApproved&&exitInProgress){e.Cancel=true;return;}
            // Closing to the tray must not cancel or wait for startup/recovery.
            bool automaticPending=personalAutomatic&&(displayedServer?.PersonalOperation.Current is {IsCompleted:false}||personalConnectionTask is {IsCompleted:false});
            if(!closingApproved&&!IsAcceptance&&!exitRequested&&(automaticPending||session?.HasMounts==true||hostControl?.Enabled==true||keyAccess?.Running==true||deploying))
            {e.Cancel=true;ShowInTaskbar=false;Hide();return;}
            if(!closingApproved&&automaticPending)
            {
                e.Cancel=true;exitInProgress=true;mountTray?.SetExiting(true);
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            }
            if(!closingApproved&&personalAutomatic&&displayedServer?.PersonalOperation.Current is {IsCompleted:false} autoConnect)
            {
                e.Cancel=true;displayedServer.Cancellation?.Cancel();
                try{await autoConnect;}catch{}
            }
            if(!closingApproved&&personalAutomatic&&personalConnectionTask is {IsCompleted:false} startup)
            {
                e.Cancel=true;personalCancellation?.Cancel();
                try{await startup;}catch{}
            }
            if(!closingApproved&&(connectionPending||serverSwitching||personalConnecting||deploying||maintenanceOperations>0||managementScope.Busy))
            {
                e.Cancel=true;exitRequested=false;exitInProgress=false;mountTray?.SetExiting(false);((App)Application.Current).CancelQueuedReopen(this);
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
                ShowMainWindow();MessageBox.Show(this,"任务正在执行，请等待完成后退出。","PokeCode");return;
            }
            if(!closingApproved)
            {
                e.Cancel=true;
                exitInProgress=true;
                mountTray?.SetExiting(true);
                long closingStarted=System.Diagnostics.Stopwatch.GetTimestamp();
                try
                {
                    await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
                    await FlushWorkspaceAsync();
                    ConnectionPhase("exit_saved",closingStarted);
                    Hide();
                    await System.Windows.Threading.Dispatcher.Yield();
                    // Confirm synchronization before releasing the authenticated file channel.
                    if(serverRuntimes.Count>0)await StopServerRuntimesAsync(lifetime.Token);
                    else if(session is {} owned)
                    {
                        if(owned.HasMounts)await Task.Run(()=>owned.UnmountAsync(lifetime.Token));
                        if(hostControl!=null)await hostControl.ReleaseWindowAsync([owned],lifetime.Token);
                    }
                    if(keyAccess!=null)await keyAccess.StopAsync();
                    ConnectionPhase("exit_released",closingStarted);
                    closingApproved=true;
                }
                catch(Exception error)
                {
                    exitRequested=false;
                    ShowMainWindow();
                    MessageBox.Show(this,error.Message,"暂未退出",MessageBoxButton.OK,MessageBoxImage.Warning);
                }
                finally
                {
                    exitInProgress=false;
                    if(!closingApproved){stoppingServers=false;mountTray?.SetExiting(false);((App)Application.Current).CancelQueuedReopen(this);}
                }
                if(closingApproved)Close();
                return;
            }
            mobile?.Dispose();hostControl?.Dispose();mountTray?.Dispose();logTimer.Stop();lifetime.Cancel();services.Dispose();clients.Dispose();session?.Dispose();
            foreach(var value in serverRuntimes.Values.ToArray()){value.Access?.Dispose();value.Session?.Dispose();}browser.Dispose();
        };
    }
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
    private void ApplyWindowCorners()
    {
        if(!OperatingSystem.IsWindowsVersionAtLeast(10,0,22000))return;
        var handle=new System.Windows.Interop.WindowInteropHelper(this).Handle;
        if(handle==IntPtr.Zero)return;
        // Keep the native frame: DWM rounds the WebView child and preserves edge resizing.
        int preference=WindowState==WindowState.Maximized?1:2;
        _=DwmSetWindowAttribute(handle,33,ref preference,sizeof(int));
        int borderColor=unchecked((int)0xfffffffe); // DWMWA_COLOR_NONE keeps rounding and native resizing without an outline.
        _=DwmSetWindowAttribute(handle,34,ref borderColor,sizeof(int));
    }
    internal void ActivateRunningWindow(){if(!waitingForFirstFrame&&!exitInProgress&&!closingApproved)ShowMainWindow();}
    internal bool ExitInProgress=>exitInProgress||closingApproved;
    private void ShowMainWindow(){if(waitingForFirstFrame)return;ShowInTaskbar=true;if(WindowState==WindowState.Minimized)WindowState=WindowState.Normal;Show();Activate();}
    private async Task ReconnectMountsFromTrayAsync()
    {
        if(exitInProgress||session is not {HasMounts:true} target)return;
        var trace=CanReportDiagnostics?services.BeginDiagnostic("mount_reconnect"):null;
        Exception? failure=null;
        try
        {
            await Task.Run(()=>target.RecoverMountsAsync(lifetime.Token),lifetime.Token);
            var status=target.GetMountStatus();
            if(status.State is "reconnecting" or "attention")failure=status.AuthenticationRequired
                ? new Renci.SshNet.Common.SshAuthenticationException("Mount authentication required.") : new IOException();
        }
        catch(Exception error){failure=error;MessageBox.Show(this,error.Message,"挂载守护");}
        finally{if(trace!=null)_=services.SendDiagnosticAsync(trace,failure,lifetime.Token);}
    }

    private Task<T> RunWithDiagnosticAsync<T>(string operation,Func<Task<T>> run,bool background=false)
        =>CanReportDiagnostics?services.WithDiagnosticAsync(operation,run,lifetime.Token,background):run();

    private object TrayStatus()
    {
        var host=hostControl?.Status;
        return new {apiMode=false,running=keyAccess?.Running==true,startedAt=keyAccess?.StartedAt,connection=keyAccess?.ConnectionStatus,
            mount=session?.GetMountStatus(),host=new{enabled=host?.Enabled==true},exiting=exitInProgress};
    }
    private void PublishMountStatus(MountStatus status)
    {
        if(browser.CoreWebView2!=null&&!lifetime.IsCancellationRequested)_=Publish();
        async Task Publish(){try{await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeMountStatus?.("+JsonSerializer.Serialize(status,JsonDefaults.Options)+")");}catch{}}
    }
    private async Task InitializeAsync()
    {
        try
        {
            if(IsAcceptance)File.AppendAllText(arguments[2]+".stage.log","窗口已加载\n");
            if(!IsAcceptance)await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            Directory.CreateDirectory(dataDirectory);
            _=WatchPhoneAsync();
            var options = new CoreWebView2EnvironmentOptions();
            if(IsAcceptance)options.AdditionalBrowserArguments="--disable-gpu";
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDirectory, "WebView"), options);
            await browser.EnsureCoreWebView2Async(environment);
            if(!IsAcceptance)await WorkbenchOrigin.PrepareAsync(browser.CoreWebView2,Path.Combine(AppContext.BaseDirectory,"Web"),lifetime.Token);
            if(IsAcceptance)await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.__pokeCodeAcceptance=true;");
            await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.__pokeCodeExecutor="+JsonSerializer.Serialize(Executor)+";");
            if(IsAcceptance)File.AppendAllText(arguments[2]+".stage.log","WebView 已就绪\n");
            if (arguments.Length>=3&&arguments[0]=="--acceptance")
            { using var cfg = JsonDocument.Parse(File.ReadAllText(arguments[1])); acceptanceFingerprint = cfg.RootElement.GetProperty("fingerprint").GetString(); }
            browser.CoreWebView2.SetVirtualHostNameToFolderMapping(WorkbenchOrigin.Host, Path.Combine(AppContext.BaseDirectory, "Web"), CoreWebView2HostResourceAccessKind.DenyCors);
            if(IsAcceptance)await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.__pokeCodeAcceptance=true;window.__pokeCodeConnectionAcceptance="+(arguments[0]=="--connection-acceptance"?"true":"false")+";");
            await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("""
                if(window===window.top){
                window.__pokeCodeDesktop=true;
                for(const name of ['click','keydown'])document.addEventListener(name,e=>{if(!window.pokeCodeNativeReady&&!e.target.closest?.('[data-pokecode-startup-close]')){e.preventDefault();e.stopImmediatePropagation();}},true);
                document.addEventListener('DOMContentLoaded',()=>{
                  if(window.pokeCodeNativeReady)return;
                  document.querySelector('main')?.setAttribute('inert','');
                  const light=localStorage.getItem('safecode.theme')==='light';
                  const panel=document.createElement('div');panel.style.cssText='position:fixed;inset:0;background:'+(light?'#fafaf8':'#161616')+';display:grid;place-content:center;padding:35px;font:14px system-ui,sans-serif;color:'+(light?'#252525':'#ececec')+';text-align:center';
                  const message=document.createElement('p');message.textContent='客户端核心模块加载失败，已停止运行。请检查软件包是否完整。';
                  const close=document.createElement('button');close.setAttribute('data-pokecode-startup-close','');close.textContent='退出';close.onclick=()=>window.chrome.webview.postMessage({id:'failed-startup-close',op:'window.close',args:{}});panel.append(message,close);document.body.append(panel);
                });
                }
                """);
            browser.CoreWebView2.Settings.IsPasswordAutosaveEnabled=false;
            browser.CoreWebView2.Settings.IsGeneralAutofillEnabled=false;
            browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            browser.CoreWebView2.Settings.IsStatusBarEnabled = false;
            browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
            browser.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (WorkbenchOrigin.Owns(e.Uri)) return;
                e.Cancel = true;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) && (uri.Scheme == "https" || uri.Scheme == "http")) WindowsClients.OpenUrl(e.Uri);
            };
            browser.CoreWebView2.NewWindowRequested += (_, e) => { e.Handled = true; try { WindowsClients.OpenUrl(e.Uri); } catch { } };
            browser.CoreWebView2.WebMessageReceived += OnMessage;
            browser.CoreWebView2.NavigationCompleted += async (_, e) =>
            {
                if(!IsAcceptance)
                {
                    try
                    {
                        if(e.IsSuccess){await RevealRenderedWindowAsync();RestoreStartupConnection();}
                        else RevealPreparedWindow();
                    }
                    catch(Exception error)when(error is InvalidOperationException or System.Runtime.InteropServices.COMException or TimeoutException)
                    {
                        RevealPreparedWindow();
                        if(e.IsSuccess)RestoreStartupConnection();
                    }
                    catch(OperationCanceledException)when(lifetime.IsCancellationRequested){}
                }
                if(e.IsSuccess&&IsAcceptance){if(arguments[0]=="--ip-acceptance"){using var cfg=JsonDocument.Parse(File.ReadAllText(arguments[1]));await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeRunIpAcceptance("+cfg.RootElement.GetRawText()+")");}else if(arguments[0]=="--maintenance-acceptance")await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeRunMaintenanceAcceptance()");else if(arguments[0]=="--connection-acceptance"){using var cfg=JsonDocument.Parse(File.ReadAllText(arguments[1]));await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeRunConnectionAcceptance("+cfg.RootElement.GetRawText()+")");}else if(arguments[0]=="--services-acceptance")await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeRunServicesAcceptance()");else await RunAcceptanceAsync(arguments[1],arguments[2]);}
            };
            browser.Source = new Uri(WorkbenchOrigin.Base+"/web/index.html");
            // Start remote recovery after local navigation has been dispatched.
            if(!IsAcceptance)_=Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Background,new Action(StartEarlyStartupConnection));
        }
        catch (Exception error)
        {
            if(IsAcceptance)File.WriteAllText(arguments[2]+".error.txt",error.ToString());
            RevealPreparedWindow();MessageBox.Show(this, "客户端初始化未完成。\n\n" + error.Message, "PokeCode", MessageBoxButton.OK, MessageBoxImage.Warning); Close();
        }
    }
    private async void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!WorkbenchOrigin.Owns(e.Source)) return;
        string id = "",operation="";
        DiagnosticTrace? diagnostic=null;Exception? diagnosticError=null;
        try
        {
            using var document = JsonDocument.Parse(e.WebMessageAsJson); var root = document.RootElement;
            id = root.GetProperty("id").GetString() ?? ""; operation = root.GetProperty("op").GetString() ?? "";
            if(IsAcceptance)File.AppendAllText(arguments[2]+".stage.log","RPC "+operation+"\n");
            var args = root.TryGetProperty("args", out var value) ? value : default;
            if(exitInProgress&&operation!="workbench.sessionFlushed")throw new InvalidOperationException("正在安全退出，请稍候。");
            bool maintenance=operation is "ports.save" or "cloud.install" or "cloud.expose" or "mount.install" or "mount.apply" or "ip.apply" or "host.enable" or "host.disable" or "connection.reauthenticate";
            if(maintenance)maintenanceOperations++;
            if(CanReportDiagnostics)
            {
                string? diagnosticOperation=DiagnosticTrace.OperationFor(operation,args);
                if(diagnosticOperation!=null)diagnostic=services.BeginDiagnostic(diagnosticOperation,DiagnosticTrace.IsBackgroundOperation(diagnosticOperation,args));
                if(diagnostic!=null)lock(logLock)diagnosticTraces[diagnostic.Operation]=diagnostic;
            }
            object? answer;try{answer=await HandleAsync(operation,args,error=>diagnosticError=error);}finally{if(maintenance)maintenanceOperations--;}

            await FlushLogsAsync();
            await RespondAsync(id, answer, null);
        }
        catch (Exception error) { if(operation.StartsWith("workbench.",StringComparison.Ordinal)||operation.StartsWith("servers.",StringComparison.Ordinal))ConnectionJournal.Write(Executor,displayedServer?.Id??"none","rpc_failed_"+operation.Replace('.','_'),DiagnosticTrace.ErrorKind(error));diagnosticError=error;string? issue=diagnostic==null?null:services.RecordFailure(diagnostic,error);await RespondAsync(id, null, ConnectionErrors.DescribeOperation(error)+(issue==null?"":"\n问题编号："+issue)); }
        finally
        {
            if(diagnostic!=null)
            {
                lock(logLock){if(diagnosticTraces.GetValueOrDefault(diagnostic.Operation)==diagnostic)diagnosticTraces.Remove(diagnostic.Operation);}
                if(operation!="connect"||pendingHostTrust==null||diagnosticError!=null)_=services.SendDiagnosticAsync(diagnostic,diagnosticError,lifetime.Token);
            }
        }
    }
    private DesktopKeyAccess KeyAccess => keyAccess??=CreateServerKeyAccess();

    internal static bool BlocksServerSwitch(string action, JsonElement args) =>
        !DesktopKeyAccess.IsWorkbenchRead(action,args);

    private async Task<object?> HandleAsync(string operation,JsonElement args,Action<Exception>? observeFailure=null)
    {
        if((operation is "ports.list" or "ports.save") && args.ValueKind==JsonValueKind.Object && !args.TryGetProperty("_management",out _))return await PortSettingsAsync(operation,args);
        if(operation.StartsWith("mobile.",StringComparison.Ordinal) && Executor=="claude" && !args.TryGetProperty("_management",out _))
            return await MobileSettingsAsync(operation,args);
        if(args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("_management",out _))return await DispatchManagementAsync(operation,args);
        if(operation=="management.open")return await OpenManagementAsync(args.GetProperty("id").GetString()??"");
        if(operation=="management.close"){managementScope.Close(args.GetProperty("token").GetString());return true;}
        if(managementScope.Request.Value is {} managed&&operation is "workbench.connection" or "workbench.diagnostics" or "connection.info" or "connection.reauthenticate" or "host.status" or "host.enable" or "host.disable" or "mount.status" or "desktop.resolution.get" or "desktop.resolution.save")return await ManagedSpecialAsync(operation,args,managed);
        string Read(string key, string fallback = "") => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(key, out var value) ? value.GetString() ?? fallback : fallback;
        if(operation.StartsWith("servers.",StringComparison.Ordinal))return await HandleServersAsync(operation[8..],args);
        if(serverSwitching&&operation is not ("host.trust" or "connection.cancel" or "window.minimize" or "window.maximize" or "window.resize" or "window.close" or "window.drag" or "window.state" or "window.theme" or "window.menu" or "window.mode.choose" or "workbench.connection" or "workbench.cachedModels" or "workbench.state"))
            throw new InvalidOperationException("正在切换服务器，请等待连接完成。");
        if(operation.StartsWith("workbench.",StringComparison.Ordinal))
        {
            var action=operation[10..];
            if(action=="sessionFlushed")
            {
                if(args.TryGetProperty("token",out var token)&&token.GetString()==workspaceFlushToken)
                    workspaceFlush?.TrySetResult(args.TryGetProperty("ok",out var ok)&&ok.ValueKind==JsonValueKind.True);
                return new{ok=true};
            }
            if(action=="attachments")return WorkbenchBridge.PickAttachments();
            if(action=="pasteAttachments")return await WorkbenchBridge.PasteAttachmentsAsync();
            if(personalConnecting&&action is not ("connection" or "cachedModels" or "state" or "thread" or "events"))throw new InvalidOperationException("正在连接服务器，请稍候。");
            if(action=="uiZoom"){
                double percent=args.GetProperty("value").GetDouble();
                if(!double.IsFinite(percent)||percent<80||percent>150)throw new InvalidOperationException("缩放范围为80%至150%。");
                if(Math.Abs(browser.ZoomFactor-percent/100)>.001)browser.ZoomFactor=percent/100;
                return new{ok=true};
            }
            if(action=="save")return SaveOutput(args);
            if(action=="outputPreferences")return OutputPreferences(args);
            if(action=="connection"){EnsureOutputWatch();return new{connected=session?.IsConnected==true,host=session?.Host??ServerProfiles.Current?.Connection.Host,
                desktopReady=session?.Server?.DesktopReady==true,apiConfigured=KeyAccess.Configured,apiRunning=KeyAccess.Running,serverId=ServerProfiles.Current?.Id,serverName=ServerProfiles.Current?.Name,generation=serverEpoch,parallel=true,unifiedHistory=false,connecting=personalConnecting||serverSwitching,state=personalState,message=personalMessage};
            }
            if(action is "turn" or "action")args=OutputContext(args);
            if(args.TryGetProperty("_server",out var requestedServer)&&requestedServer.GetString()!=ServerProfiles.Current?.Id)throw new InvalidOperationException("服务器已切换，请重新打开项目。");
            if(action=="diagnostics")return await DiagnoseConnectionsAsync(args);
            if(action=="repairLocal")return await RepairLocalConnectionAsync();
            var epoch=serverEpoch;var access=KeyAccess;
            // Account queries are POSTs. Late replies are already guarded by serverEpoch.
            bool mutation=BlocksServerSwitch(action,args);
            if(mutation)workbenchMutations++;
            try
            {
                if(Executor=="antigravity"&&action=="action"&&args.TryGetProperty("action",out var nativeAction)&&nativeAction.GetString()=="executor-manage"&&args.TryGetProperty("scope",out var nativeScope)&&nativeScope.GetString()=="project"&&args.TryGetProperty("op",out var nativeOp)&&nativeOp.GetString() is "files-list" or "file-read" or "file-write" or "file-toggle")
                {
                    if(!localFiles.TryResolveWorkspace(access,args,out var projectRoot,out var projectTarget))throw new InvalidOperationException("请先选择项目。");
                    if(projectTarget=="local"){
                        var value=await LocalFilePreview.ProjectAgyCustomizationAsync(projectRoot,args,lifetime.Token);
                        if(epoch!=serverEpoch)throw new InvalidOperationException("服务器已切换，请重新打开项目自定义。");
                        return value;
                    }
                }
                if(action is "cliMemory" or "cliManage")
                {
                    if(session?.IsConnected!=true||!args.TryGetProperty("_server",out var memoryServer)||memoryServer.GetString()!=ServerProfiles.Current?.Id)
                        throw new InvalidOperationException("请先连接要编辑的服务器。");
                    var request=System.Text.Json.Nodes.JsonNode.Parse(args.GetRawText())!.AsObject();
                    request.Remove("workspace");
                    request.Remove("management");
                    if(action=="cliManage")request["management"]=true;
                    if(action=="cliMemory"&&args.TryGetProperty("scope",out var memoryScope)&&memoryScope.GetString()=="project")
                    {
                        if(!localFiles.TryResolveWorkspace(access,args,out var projectRoot,out var projectTarget))
                            throw new InvalidOperationException("请先选择项目。");
                        if(projectTarget=="local")return await LocalFilePreview.ProjectMemoryAsync(projectRoot,args,lifetime.Token);
                        request["workspace"]=projectRoot;
                    }
                    var value=await session.RequestAsync<JsonElement>("cli_memory",request,lifetime.Token);
                    if(epoch!=serverEpoch)throw new InvalidOperationException("服务器已切换，请重新打开全局记忆。");
                    return value;
                }
                if(action=="files"&&localFiles.TryResolve(access,args,out var root))
                {
                    var local=await LocalFilePreview.ReadAsync(root,args,lifetime.Token);
                    if(epoch!=serverEpoch)throw new InvalidOperationException("服务器已切换，已忽略旧响应。");
                    return local;
                }
                bool refreshModelsFlag=action=="state"&&args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("refreshModels",out var rf)&&rf.ValueKind==JsonValueKind.True;
                if(action=="state"&&!refreshModelsFlag&&displayedServer is {} cachedOwner&&ReferenceEquals(cachedOwner.Access,access)&&cachedOwner.CachedStateHandoff&&cachedOwner.CachedState is {} preloaded&&Environment.TickCount64-cachedOwner.CachedStateAt<15000)
                {
                    cachedOwner.CachedStateHandoff=false;
                    localFiles.Observe(access,action,preloaded);
                    return preloaded;
                }
                var answer=await access.WorkbenchAsync(action,args,lifetime.Token);
                if(epoch!=serverEpoch)throw new InvalidOperationException("服务器已切换，已忽略旧响应。");
                if(action=="state"&&displayedServer is {} owner&&ReferenceEquals(owner.Access,access)){owner.CachedState=answer;owner.CachedStateAt=Environment.TickCount64;owner.CachedStateHandoff=false;}
                localFiles.Observe(access,action,answer);return answer;
            }
            finally{if(mutation)workbenchMutations--;}
        }
        switch (operation)
        {
            case "host.status": hostControl??=WindowsHostControl.Acquire(ConnectionStateDirectory);return session?.HostControlStatus??new HostControlStatus(false,"disabled",hostControl.DefaultAlias,"","未启用");
            case "host.enable":
                if(!args.TryGetProperty("riskAccepted",out var risk)||!risk.GetBoolean())throw new InvalidOperationException("请先阅读并确认本机远程控制权限说明。");
                if(deploying)throw new InvalidOperationException("请等待当前操作完成。");
                hostControl??=WindowsHostControl.Acquire(ConnectionStateDirectory);deploying=true;activeStep="host_enable";
                try{return await hostControl.EnableAsync(RequireSession(),Read("alias"),lifetime.Token,channelScope:Executor=="claude"?"":Executor);}finally{deploying=false;activeStep="";}
            case "host.disable":
                if(deploying)throw new InvalidOperationException("请等待当前操作完成。");
                if(displayedServer!=null||keyAccess?.ReusesHostControl==true)
                {
                    if(keyAccess!=null)await keyAccess.StopAsync();
                }
                var disabled=hostControl==null||session==null?new HostControlStatus(false,"disabled","","","未启用"):await hostControl.DisableForAsync(session,lifetime.Token);
                CaptureDisplayedServer();if(displayedServer is {} stopped){stopped.State="ssh";stopped.Message="SSH已连接，本机访问已停用。";PublishRuntime(stopped);}return disabled;
            case "preview.begin":
                if(connectionPending||deploying||maintenanceOperations>0||session?.HasMounts==true||hostControl?.Enabled==true)throw new InvalidOperationException("请先结束当前操作并卸载目录，再进入开发预览。");
                connecting?.Cancel();pendingHostTrust=null;clients.Dispose();session?.Dispose();session=null;return true;
            case "window.resize":
                if(!IsAcceptance)return true;
                var api = Read("layout") == "api";
                MinHeight = api ? 495 : 500;
                Width = api ? 660 : args.GetProperty("wide").GetBoolean() ? 740 : 360;
                Height = api ? 495 : args.GetProperty("wide").GetBoolean() ? 634 : 536;
                Left = Math.Max(0, (SystemParameters.WorkArea.Width - Width) / 2); Top = Math.Max(0, (SystemParameters.WorkArea.Height - Height) / 2); return true;
            case "window.drag":
                BeginNativeWindowDrag();return true;
            case "window.state": return MainWindowState();
            case "window.menu": OpenNativeWindowMenu();return true;
            case "window.mode.choose": ((App)Application.Current).ShowExecutorSelector();return true;
            case "window.theme": await SyncWindowSurfaceThemeAsync(Read("theme")=="light");return true;
            case "window.minimize": WindowState = WindowState.Minimized; return true;
            case "window.maximize": WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; return true;
            case "window.close": Close(); return true;
            case "window.exit":
                // Leave the WebView message callback before initiating shutdown.
                if(!exitRequested)
                {
                    exitRequested=true;
                    _=Dispatcher.InvokeAsync(Close,System.Windows.Threading.DispatcherPriority.Background);
                }
                return true;
            case "copy": Clipboard.SetText(Read("text")); return true;
            case "services.preferences": return services.Preferences();
            case "feedback.send": await services.SendFeedbackAsync(Read("message"),lifetime.Token);return true;
            case "gateways.resume-settings":
                if(IsAcceptance)return null;
                var remembered=LocalSecrets.Load();
                return null;
            case "login.restoreAvailable": return LocalSecrets.HasSavedLogin;
            case "login.load": case "login.restoreSaved": return ServerProfiles.Current?.Connection??LocalSecrets.Load();
            case "connection.info": return session==null?null:new{host=session.Host,port=session.Port,username=session.LoginUsername};
            case "connection.reauthenticate":
                if(deploying||connectionPending||maintenanceOperations>1)throw new InvalidOperationException("请等待当前操作完成后更新登录密码。");
                var recovering=session??throw new InvalidOperationException("请先登录服务器。");deploying=true;
                try
                {
                    using var recoveryTimeout=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);recoveryTimeout.CancelAfter(TimeSpan.FromSeconds(90));
                    await Task.Run(()=>recovering.ReauthenticateAsync(Read("password"),recoveryTimeout.Token));
                    try{RememberServerLogin(new(recovering.Host,recovering.LoginUsername,Read("password"),recovering.Port));}catch{QueueLog("connection","新密码已验证，但登录记忆未能保存，下次请重新填写。");}
                    return new{ready=true,mount=recovering.GetMountStatus()};
                }
                catch(Exception error){throw new InvalidOperationException(ConnectionErrors.Describe(error),error);}
                finally{deploying=false;}
            case "pickFolder": var dialog = new OpenFolderDialog { Title = Read("title","选择文件夹"), InitialDirectory=Directory.Exists(Read("path"))?Read("path"):Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) }; return dialog.ShowDialog(this) == true ? dialog.FolderName : null;
            case "acceptance.capture":
                if(!IsAcceptance)throw new InvalidOperationException("未启用验收模式。");
                string tag=Read("tag");if(tag!="login"&&tag!="notice"&&tag!="deployment"&&tag!="mount"&&tag!="custom"&&tag!="services"&&tag!="loading"&&tag!="error"&&tag!="advanced"&&tag!="trust"&&tag!="resolution"&&tag!="draft"&&tag!="install"&&tag!="folder"&&tag!="maintenance"&&tag!="ip"&&tag!="update")throw new ArgumentException("截图标识无效。");
                await Task.Delay(200);using(var image=File.Create(arguments[2]+"."+tag+".png"))await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);return true;
            case "acceptance.window-sizes":
                if(!IsAcceptance)throw new InvalidOperationException("未启用验收模式。");
                using(var window=new RdpDesktop(new(1024,768))){window.Show();await Task.Delay(150);var small=new{width=window.Width,height=window.Height};window.ApplyResolution(new(1600,900));var large=new{width=window.Width,height=window.Height};if(large.width<=small.width)throw new InvalidOperationException("分辨率增加后窗口未变大。");window.ApplyResolution(new(1024,768));if(window.Width!=small.width||window.Height!=small.height)throw new InvalidOperationException("分辨率减小后窗口未还原。");window.ApplyResolution(new(1920,1080));var area=System.Windows.Forms.Screen.FromControl(window).WorkingArea;if(!area.Contains(window.Bounds))throw new InvalidOperationException("桌面窗口超出工作区。");window.Close();return new{success=true,small,large,screenBoundsRespected=true};}
            case "acceptance.connect-current":
                if(!IsAcceptance||arguments[0]!="--maintenance-acceptance"||supportSettings==null)throw new InvalidOperationException("未启用维护验收。");
                session=new SshSession(dataDirectory);session.Log+=text=>QueueLog(activeStep,text);session.DirectoryLog+=text=>QueueLog("folder",text);
                var inspected=await Task.Run(()=>session.ConnectAsync(supportSettings,key=>key.Fingerprint==supportFingerprint,lifetime.Token));return new{server=inspected,username=supportSettings.Username};
            case "acceptance.hostname":
                if(!IsAcceptance||arguments[0]!="--maintenance-acceptance")throw new InvalidOperationException("未启用维护验收。");return (await RequireSession().ExecuteTextAsync("hostname",lifetime.Token)).Trim();
            case "acceptance.cloud-http":
                if(!IsAcceptance||arguments[0]!="--maintenance-acceptance")throw new InvalidOperationException("未启用维护验收。");uint preview=await RequireSession().ForwardAsync(3001,lifetime.Token);using(var http=new System.Net.Http.HttpClient{Timeout=TimeSpan.FromSeconds(15)}){using var reply=await http.GetAsync("http://127.0.0.1:"+preview,lifetime.Token);return new{status=(int)reply.StatusCode};}
            case "client.verify":
                if(!IsAcceptance)throw new InvalidOperationException("未启用验收模式。");
                return new{desktopLogin=await clients.VerifyDesktopLoginAsync(RequireSession(),lifetime.Token),savedLogin=LocalSecrets.Load()?.Host==RequireSession().Host};
            case "acceptance.done":
                if (!IsAcceptance) throw new InvalidOperationException("当前未启用验收模式。");
                string output = arguments[2]; Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
                File.WriteAllText(output + ".json", args.GetRawText());
                await Task.Delay(400);
                using (var file = File.Create(output + ".png")) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
                Environment.ExitCode = args.GetProperty("success").GetBoolean() ? 0 : 1;
                _ = Dispatcher.BeginInvoke(() => Close()); return true;
            case "connection.cancel": connecting?.Cancel();pendingHostTrust=null;return true;
            case "host.trust":
                if(pendingHostTrust is not {} challenge||challenge.Token!=Read("token"))throw new InvalidOperationException("服务器身份确认已失效，请重新连接。");
                new HostTrustStore(ConnectionStateDirectory).Accept(challenge.Key);pendingHostTrust=null;return true;
            case "connect":
                ValidateServerConnection(args);
                if(session?.HasMounts==true||hostControl?.Enabled==true)throw new InvalidOperationException("正在保护挂载目录或本机控制通道，请先停用并安全卸载再更换连接。");
                if(connectionPending)throw new InvalidOperationException("连接正在处理中，请稍候。");
                connectionPending=true;try{connecting?.Dispose();connecting=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);connecting.CancelAfter(TimeSpan.FromSeconds(90));
                session?.Dispose(); session = new SshSession(ConnectionStateDirectory);
                session.Log += text => {if(IsAcceptance)File.AppendAllText(arguments[2]+".stage.log","SSH "+text+"\n");QueueLog(activeStep,text);};
                session.DirectoryLog+=text=>QueueLog("folder",text);
                var settings = new ConnectionSettings(Read("host"), Read("username"), Read("password"), args.TryGetProperty("port", out var port) ? port.GetInt32() : 22);
                    var current=session;var server=await Task.Run(()=>current.ConnectAsync(settings,host=>acceptanceFingerprint!=null&&acceptanceFingerprint==host.Fingerprint,connecting.Token),connecting.Token);
                    pendingHostTrust=null;
                    var gatewayWarnings=new List<string>();
                    try{RememberServerLogin(settings);}
                    catch(Exception error) when(error is IOException or UnauthorizedAccessException or System.Security.Cryptography.CryptographicException)
                    {
                        gatewayWarnings.Add("连接已成功，但无法保存本机登录信息。");
                    }
                    if(!IsAcceptance)
                    {
                        deploying=true;
                        try
                        {
                        }
                        finally{deploying=false;}
                    }
                    return new{ready=true,server,gatewayWarnings};
                }catch(HostTrustRequiredException error){string token=Guid.NewGuid().ToString("N");pendingHostTrust=(token,error.Key);return new{requiresTrust=true,token,key=error.Key};}
                catch(Exception error){
                    pendingHostTrust=null;
                    if(args.TryGetProperty("automatic",out var automatic)&&automatic.ValueKind==JsonValueKind.True&&ConnectionErrors.CanRetry(error)){
                        observeFailure?.Invoke(error);
                        return new{retryable=true,message=ConnectionErrors.Describe(error)};
                    }
                    throw new InvalidOperationException(ConnectionErrors.Describe(error),error);
                }
                finally{connectionPending=false;}

            case "job.resume":
                if(deploying)throw new InvalidOperationException("已有任务正在监控。");deploying=true;activeStep=Read("operation");
                try{return await RequireSession().ResumeJobAsync(Read("jobId"),lifetime.Token);}finally{deploying=false;activeStep="";}
            case "inspect": return await InspectExecutorAsync(RequireSession(),lifetime.Token);
            case "ip.info": return await IpIntelligenceService.QueryAsync(Read("ip"),lifetime.Token);
            case "metrics": return await RequireSession().MeasureNetworkAsync(lifetime.Token);
            case "resources": return await RequireSession().ReadResourceStatsAsync(lifetime.Token);
            case "environment.assess": return await RequireSession().AssessEnvironmentAsync(lifetime.Token);
            case "deploy":
                if (deploying) throw new InvalidOperationException("另一个任务正在执行，请等待。");
                deploying = true; activeStep = Read("step");
                try
                {
                    var target = RequireSession();
                    if(activeStep=="antigravity"&&Executor=="antigravity")return await DeployAntigravityAsync(target,lifetime.Token);
                    var locale = activeStep=="input_remove" ? null : preferences.RequireDeploymentChoices(target);
                    var draft = activeStep=="account" ? preferences.ReadDraft(target) ?? throw new InvalidOperationException("请先保存工作账户设置。") : null;
                    var result = await target.DeployAsync(activeStep, locale, draft?.Username??"workspace", lifetime.Token, draft?.Password??"", draft?.Hostname??"");
                    if(activeStep=="account"&&result.Statuses.GetValueOrDefault("account"))preferences.ClearDraft(target);
                    return result;
                }
                finally { deploying = false; activeStep = ""; }
            case "folder.create": return await RequireSession().CreateDirectoryAsync(Read("path"),Read("name"),lifetime.Token);
            case "folder.cancel": try{browsing?.Cancel();}catch(ObjectDisposedException){}return true;
            case "folder.list":
                try{browsing?.Cancel();}catch(ObjectDisposedException){}browsing=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                using(var timeout=browsing){timeout.CancelAfter(TimeSpan.FromSeconds(12));try{return await RequireSession().ListDirectoriesAsync(Read("path"),timeout.Token);}catch(Exception error)when(error is OperationCanceledException or Renci.SshNet.Common.SshOperationTimeoutException){throw new TimeoutException("读取目录超时，请检查网络或挂载目录，稍后重试。",error);}}
            case "account.draft.get": return preferences.ReadDraft(RequireSession());
            case "account.change.status": return new{requiresConfirmation=preferences.RequiresAccountConfirmation(RequireSession())};
            case "account.draft.save": preferences.SaveDraft(RequireSession(),new(Read("username"),Read("hostname"),Read("password")));return true;
            case "deployment.settings.get": return preferences.ReadDeploymentChoices(RequireSession());
            case "deployment.locale.save": return preferences.SaveDeploymentLocale(RequireSession(),Read("region"));
            case "desktop.resolution.get": return preferences.ReadResolution();
            case "desktop.resolution.save": var resolution=new DesktopResolution(args.GetProperty("width").GetInt32(),args.GetProperty("height").GetInt32());preferences.SaveResolution(resolution);return clients.ResizeOpenDesktops(resolution);
            case "account": return await RequireSession().RequestAsync<AccountInfo>("account_info", null, lifetime.Token);
            case "desktop":
                var desktopServerId = managementScope.Request.Value?.Runtime.Id;
                await clients.OpenDesktopAsync(RequireSession(), lifetime.Token,
                    desktopServerId is null ? preferences.ReadResolution() : ServerResolution(desktopServerId),
                    desktopServerId is null ? ServerProfiles.Current?.Name : ServerProfiles.Get(desktopServerId).Name);
                return true;
            case "cloud.install":
                if(deploying)throw new InvalidOperationException("已有任务正在执行，请等待完成。");deploying=true;activeStep="cloud";
                try{return await Task.Run(()=>RequireSession().RequestAsync<ServerInfo>("cloud",null,lifetime.Token));}finally{deploying=false;activeStep="";}
            case "cloud.open":
                if (RequireSession().Server?.CloudReady != true) throw new InvalidOperationException("请先安装 CloudCLI。");
                if(deploying)throw new InvalidOperationException("请等待当前部署完成后打开 CloudCLI。");
                await RequireSession().RequestAsync<ServerInfo>("cloud_setup",null,lifetime.Token);
                uint cloudPort = await RequireSession().ForwardAsync(3001, lifetime.Token); WindowsClients.OpenUrl("http://127.0.0.1:" + cloudPort); return true;
            case "cloud.expose":
                if (RequireSession().Server?.CloudReady != true) throw new InvalidOperationException("请先安装 CloudCLI。");
                if (deploying) throw new InvalidOperationException("已有任务正在执行，请等待完成。");
                deploying = true; activeStep = "cloud_public";
                try
                {
                    string host = RequireSession().Host;
                    return await Task.Run(() => RequireSession().RequestAsync<JsonElement>("cloud_public", new { host }, lifetime.Token));
                }
                finally { deploying = false; activeStep = ""; }
            case "mount.settings": return RequireSession().ReadMountMappings();
            case "mount.install":
                if(deploying)throw new InvalidOperationException("已有任务正在执行，请等待完成。");deploying=true;activeStep="mount_install";
                try{return await Task.Run(()=>RequireSession().RequestAsync<ServerInfo>("mount_install",null,lifetime.Token));}finally{deploying=false;activeStep="";}
            case "mount.status": return session?.GetMountStatus()??new MountStatus(0,"idle","未挂载目录",0,0,0,0,0);
            case "mount.status.open": mountTray?.Open(); return true;
            case "mount.apply":
                var mappings=JsonSerializer.Deserialize<List<MountMapping>>(args.GetProperty("mappings"), JsonDefaults.Options) ?? [];
                if(deploying)throw new InvalidOperationException("已有任务正在执行，请等待完成。");deploying=true;activeStep="mount_apply";
                try{return await Task.Run(()=>RequireSession().ApplyMountsAsync(mappings,lifetime.Token));}finally{deploying=false;activeStep="";}
            case "ip.apply":
                if(deploying)throw new InvalidOperationException("已有任务正在执行，请等待完成。");deploying=true;activeStep="ip_policy";
                try
                {
                    var changed=await RequireSession().ApplyIpPolicyAsync(JsonSerializer.Deserialize<IpPolicySettings>(args,JsonDefaults.Options)??throw new ArgumentException("缺少 IP 设置。"),lifetime.Token);
                    try{if(managementScope.Request.Value is {} managedIp)ServerProfiles.UpdateVerifiedEndpoint(managedIp.Runtime.Id,managedIp.Session.Host,managedIp.Session.Port);else{var saved=LocalSecrets.Load();if(saved!=null)LocalSecrets.Save(saved with{Host=RequireSession().Host,Port=RequireSession().Port});}}catch(Exception){QueueLog(activeStep,"服务器设置已保存；本机连接记忆未能更新，下次请填写新入口。");}
                    return changed;
                }
                finally{deploying=false;activeStep="";}
            case "socks.status":
                return await RequireSession().RequestAsync<SocksEgressStatus>("socks_status",null,lifetime.Token);
            case "socks.probe":
            case "socks.enable":
            case "socks.disable":
                if(deploying)throw new InvalidOperationException("已有任务正在执行，请等待完成。");
                deploying=true;
                try
                {
                    var target=RequireSession();
                    if(operation=="socks.probe")return await target.ProbeSocksEgressAsync(Read("proxyUrl"),lifetime.Token);
                    if(operation=="socks.enable"&&(!args.TryGetProperty("accepted",out var acceptedSocks)||acceptedSocks.ValueKind!=JsonValueKind.True))
                        throw new InvalidOperationException("请先确认整机代理的影响。");
                    return await target.SetSocksEgressAsync(operation=="socks.enable"?Read("proxyUrl"):null,lifetime.Token);
                }
                finally{deploying=false;}
            default: throw new InvalidOperationException("未知客户端操作。");
        }
    }
    private async Task FlushLogsAsync()
    {
        List<object> lines=[];lock(logLock){while(logQueue.Count>0){var item=logQueue.Dequeue();lines.Add(new{step=item.Step,line=item.Line});}}
        if(lines.Count>0&&!lifetime.IsCancellationRequested&&browser.CoreWebView2!=null)try{await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeNativeLogs?.("+JsonSerializer.Serialize(lines,JsonDefaults.Options)+")");}catch{}
    }
    private void QueueLog(string step,string line)
    {
        lock(logLock)
        {
            string operation=step=="folder"?"directory_list":string.IsNullOrEmpty(step)?"connection":step;
            if(diagnosticTraces.TryGetValue(operation,out var diagnostic)||
                (operation=="connection"&&diagnosticTraces.TryGetValue("gateway_reconnect",out diagnostic)))diagnostic.Observe(line);
            logQueue.Enqueue((step,line));
            while(logQueue.Count>1000)logQueue.Dequeue();
        }
    }
    private SshSession RequireGatewaySession() => !connectionPending && RequestSession?.Server != null
        ? RequestSession : throw new InvalidOperationException("请先连接服务器。");
    private SshSession RequireSession() => !connectionPending&&RequestSession?.IsConnected == true&&RequestSession.Server!=null ? RequestSession : throw new InvalidOperationException("SSH 连接已断开，请重新连接。");
    private async Task RespondAsync(string id, object? result, string? error)
    {
        if (lifetime.IsCancellationRequested || browser.CoreWebView2 == null) return;
        string json = JsonSerializer.Serialize(new { id, result, error }, JsonDefaults.Options);
        await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeNativeResponse(" + json + ")");
    }
    private async Task SendLogAsync(string step, string line)
    {
        if(lifetime.IsCancellationRequested||browser.CoreWebView2==null)return;
        try{await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeNativeLog?.("+JsonSerializer.Serialize(step)+","+JsonSerializer.Serialize(line)+")");}catch{}
    }
    private async Task RunAcceptanceAsync(string configPath, string output)
    {
        try
        {
            string ready=await browser.CoreWebView2.ExecuteScriptAsync("Boolean(window.pokeCodeNativeReady)");
            if(ready!="true")throw new InvalidOperationException("核心模块未加载，已阻止概念稿模拟逻辑。");
            var config = JsonDocument.Parse(File.ReadAllText(configPath));
            string result = await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeRunAcceptance(" + config.RootElement.GetRawText() + ")");
            File.WriteAllText(output + ".bootstrap.json", result);
            // 页面通过后续消息完成连接，截图由命令驱动的验收代码触发，凭据不写入图片或结果。
        }
        catch (Exception error) { File.WriteAllText(output + ".error.txt", error.Message); Environment.ExitCode=1; Close(); }
    }
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
}
