using System.IO;
using System.Net.Http;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private ServerProfileStore? serverProfiles;
    private bool serverSwitching;
    private long serverEpoch;
    private int workbenchMutations;
    private ServerStartupSettings StartupSettings=>new(Path.Combine(dataDirectory,"server-startup.json"));
    private ServerProfileStore ServerProfiles
    {
        get
        {
            if(serverProfiles!=null)return serverProfiles;
            IReadOnlySet<string>? allowed=null;
            if(Executor=="antigravity")
            {
                var settings=Path.Combine(sharedDataDirectory,"antigravity-servers.json");
                allowed=File.Exists(settings)?(JsonSerializer.Deserialize<string[]>(File.ReadAllText(settings))??[]).ToHashSet(StringComparer.Ordinal):new HashSet<string>();
            }
            var store=new ServerProfileStore(Path.Combine(ConnectionStateDirectory,"servers.state"),LocalSecrets.Protect,LocalSecrets.Unprotect,Executor=="antigravity"?Path.Combine(dataDirectory,"active-server"):null,allowed);
            store.ImportLegacy(LocalSecrets.Load());serverProfiles=store;return store;
        }
    }
    private DesktopKeyAccess CreateServerKeyAccess()
    {
        if(displayedServer is {} value)return value.Access??=CreateRuntimeKeyAccess(value);
        var profile=ServerProfiles.Current;
        if(profile!=null)return GetServerRuntime(profile.Id).Access!;
        var access=new DesktopKeyAccess(Path.Combine(dataDirectory,"ssh-connection"),LocalSecrets.Protect,LocalSecrets.Unprotect,diagnostics:CanReportDiagnostics?services:null){Executor=Executor};
        access.UsePersonalEndpoint(()=>session?.PersonalApiEndpoint()??throw new InvalidOperationException("请先连接所选服务器。"),()=>session?.ResetPersonalApiForward());return access;
    }
    private void ValidateServerConnection(JsonElement args)
    {
        var profile=ServerProfiles.Current;if(profile==null)return;
        var supplied=new ConnectionSettings(args.GetProperty("host").GetString()??"",args.GetProperty("username").GetString()??"","",args.TryGetProperty("port",out var port)?port.GetInt32():22);
        if(!ServerProfileStore.Same(profile.Connection,supplied))throw new InvalidOperationException("请在账号面板的服务器列表中添加或切换服务器。");
    }
    private void RememberServerLogin(ConnectionSettings connection)
    {
        var current=ServerProfiles.Current;
        if(current!=null&&ServerProfileStore.Same(current.Connection,connection))
            ServerProfiles.Save(current.Id,current.Name,connection.Host,connection.Port,connection.Username,connection.Password);
        LocalSecrets.Save(connection);
    }
    private object ServerList()
    {
        CaptureDisplayedServer();var state=ServerProfiles.Load();
        return new{activeId=state.ActiveId,generation=serverEpoch,parallel=true,environmentActions=true,startup=StartupSettings.Read(state),state=personalState,message=personalMessage,
            connecting=personalConnecting||serverSwitching,switching=serverSwitching,servers=state.Servers.Select(profile=>{
                serverRuntimes.TryGetValue(profile.Id,out var value);
                return new{profile.Id,profile.Name,profile.Connection.Host,profile.Connection.Username,profile.Connection.Port,passwordSaved=true,
                    current=profile.Id==state.ActiveId,connected=value?.TransportConnected==true,connecting=value?.Busy==true,
                    state=value?.State??"disconnected",message=value?.Message??"",retained=value?.TransportConnected==true,
                    desktopReady=value?.Session?.Server?.DesktopReady==true,
                    operationPending=value?.EnvironmentOperations>0,retryScheduled=value?.AutoRestore==true&&value.Retryable&&!value.ManuallyDisconnected,
                    modelConfigured=File.Exists(Path.Combine(ServerProfiles.DataDirectory(dataDirectory,profile.Id),"ssh-connection","desktop-key.state")),
                    modelConnected=value?.Access?.Running==true&&value?.Session?.PersonalApiReady==true,ready=value?.Ready==true};})};
    }
    private async Task<object?> HandleServersAsync(string action,JsonElement args)
    {
        string Text(string name,string fallback="")=>args.ValueKind==JsonValueKind.Object&&args.TryGetProperty(name,out var value)?value.GetString()??fallback:fallback;
        if(action=="list")return ServerList();
        if(action=="startup")return StartupSettings.Save(Text("mode"),Text("defaultId"),ServerProfiles.Load());
        if(action is "restore" or "desktop" or "check" or "setupStatus" or "prepare")return await ServerEnvironmentActionAsync(action,Text("id"));
        if(action=="connect")return await ConnectPersonalServerAsync(Text("id"),args.TryGetProperty("consent",out var consent)&&consent.ValueKind==JsonValueKind.True,args.TryGetProperty("allowUnavailable",out var unavailable)&&unavailable.ValueKind==JsonValueKind.True);
        if(action=="initialize")return await InitializePersonalServerAsync(Text("id"));
        if(personalConnecting&&!personalAutomatic)throw new InvalidOperationException("连接正在处理中，请稍候。");
        if(serverSwitching)throw new InvalidOperationException("正在切换服务器，请稍候。");
        if(action=="save")
        {
            serverRuntimes.TryGetValue(Text("id"),out var editing);
            if(Text("password").Length>0&&editing?.Session?.IsConnected==true)
            {
                if(deploying||maintenanceOperations>0)throw new InvalidOperationException("请等待当前操作完成后更新密码。");
                var prior=ServerProfiles.Get(Text("id"));
                if(!ServerProfileStore.Same(prior.Connection,new(Text("host").Trim(),Text("username").Trim(),"",args.TryGetProperty("port",out var suppliedPort)?suppliedPort.GetInt32():22)))
                    throw new InvalidOperationException("其他地址、端口或用户请添加新的服务器。");
                maintenanceOperations++;try{await editing.Session.ReauthenticateAsync(Text("password"),lifetime.Token);}finally{maintenanceOperations--;}
            }
            var profile=ServerProfiles.Save(Text("id"),Text("name"),Text("host"),args.TryGetProperty("port",out var port)?port.GetInt32():22,Text("username"),Text("password"));
            return new{profile.Id,profile.Name};
        }
        if(action is "disconnect" or "remove")
        {
            string id=Text("id");var value=GetServerRuntime(id);
            if(action=="remove"&&((App)System.Windows.Application.Current).ServerInUse(id,this))throw new InvalidOperationException("另一工作模式仍在使用此服务器，请先在该窗口断开连接后再移除。");
            if(value.EnvironmentOperations>0)throw new InvalidOperationException("请等待此服务器当前操作完成。");
            if(action=="remove"&&ServerProfiles.Current?.Id==id)throw new InvalidOperationException("请先切换到其他服务器，再移除此连接。");
            bool force=args.TryGetProperty("force",out var forced)&&forced.ValueKind==JsonValueKind.True;
            if(value.Access?.Running==true&&!force)
            {
                var state=await value.Access.WorkbenchAsync("state",JsonSerializer.SerializeToElement(new{}),lifetime.Token);
                if(state.TryGetProperty("activity",out var activity)&&activity.EnumerateObject().Any(p=>p.Value.GetInt64()>0))
                    return new{requiresDisconnectConfirmation=true,message="此服务器还有运行或未确认的任务，断开会停止它的本机回连。",servers=ServerList()};
            }
            await DisconnectServerRuntimeAsync(value,lifetime.Token,removeAuthorization:action=="remove");
            if(action=="remove"){ServerProfiles.Remove(id);value.Removed=true;serverRuntimes.Remove(id);value.Access?.Dispose();}
            return ServerList();
        }
        if(action!="switch")throw new InvalidOperationException("未知服务器操作。");
        return await SwitchServerAsync(Text("id"),args.TryGetProperty("allowUnavailable",out var allow)&&allow.ValueKind==JsonValueKind.True);
    }
    private async Task<object> SwitchServerAsync(string id,bool allowUnavailable,CancellationToken? cancellationToken=null)
    {
        var ct=cancellationToken??lifetime.Token;
        if(serverSwitching)throw new InvalidOperationException("正在切换服务器，请稍候。");
        var target=ServerProfiles.Get(id);var value=GetServerRuntime(id);var prior=ServerProfiles.Current;
        value.ManuallyDisconnected=false;value.AutoRestore=true;
        if(ReferenceEquals(displayedServer,value)&&value.TransportConnected)return new{switched=false,server=value.Session!.Server,servers=ServerList(),cachedState=value.CachedState};
        if(connectionPending||deploying||maintenanceOperations>0||workbenchMutations>0)
            throw new InvalidOperationException("当前提交或保存尚未完成，请稍后切换服务器。");
        serverSwitching=true;bool committed=false;
        try
        {
            CaptureDisplayedServer();value.ManuallyDisconnected=false;
            ServerInfo server;
            try{server=await ConnectRuntimeSshAsync(value,ct);}
            catch(HostTrustRequiredException error)
            {
                value.State="attention";value.Message="请确认服务器身份。";
                var token=Guid.NewGuid().ToString("N");pendingHostTrust=(token,error.Key);
                return new{requiresTrust=true,token,key=error.Key,servers=ServerList()};
            }
            if(displayedServer==null&&keyAccess is {} legacy&&!ReferenceEquals(legacy,value.Access))
            {
                await legacy.StopAsync();legacy.Dispose();
            }
            ServerProfiles.Activate(target.Id);DisplayServer(value);serverEpoch++;
            committed=true;pendingHostTrust=null;
            try{LocalSecrets.Save(target.Connection);}catch(IOException){QueueLog("connection","最近登录信息暂未更新，已保存的服务器配置仍可使用。");}
            return new{switched=prior?.Id!=id||committed,server,servers=ServerList(),cachedState=value.CachedState};
        }
        finally{serverSwitching=false;if(!committed)serverEpoch++;}
    }
}
