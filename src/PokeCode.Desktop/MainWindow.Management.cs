using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private readonly ServerManagementScope managementScope=new();
    private SshSession? RequestSession=>managementScope.Request.Value?.Session??session;
    private async Task<object> OpenManagementAsync(string id)
    {
        if(deploying)throw new InvalidOperationException("请等待当前管理操作完成。");
        long attempt=managementScope.BeginOpen();var owner=GetServerRuntime(id);owner.EnvironmentOperations++;
        try
        {
            await ConnectRuntimeSshAsync(owner,lifetime.Token);
            var binding=managementScope.CompleteOpen(attempt,owner);var profile=ServerProfiles.Get(id);
            return new{id,profile.Name,profile.Connection.Host,profile.Connection.Port,profile.Connection.Username,binding.Token,connected=true};
        }
        catch(HostTrustRequiredException error)
        {string token=Guid.NewGuid().ToString("N");pendingHostTrust=(token,error.Key);return new{requiresTrust=true,token,key=error.Key};}
        finally{owner.EnvironmentOperations--;}
    }
    private async Task<object?> DispatchManagementAsync(string operation,JsonElement args)
    {
        var binding=args.GetProperty("_management");string id=binding.GetProperty("id").GetString()??"",token=binding.GetProperty("token").GetString()??"";
        var clean=JsonNode.Parse(args.GetRawText())!.AsObject();clean.Remove("_management");var request=JsonSerializer.SerializeToElement(clean);
        bool mutation=operation is not ("workbench.connection" or "workbench.diagnostics" or "connection.info" or "inspect" or "metrics" or "resources" or "environment.assess" or "folder.list" or "folder.cancel" or "account" or "account.change.status" or "account.draft.get" or "deployment.settings.get" or "desktop.resolution.get" or "host.status" or "mount.settings" or "mount.status" or "ip.info" or "socks.status" or "socks.probe" or "pokeCodeApi.publicStatus" or "pokeCodeApi.attach");
        if(operation=="pokeCodeApi.manage")mutation=request.GetProperty("request").GetProperty("action").GetString() is "issue" or "update" or "unbind" or "revoke" or "delete" or "set_port" or "set_origin" or "set_concurrency" or "set_prompt_review" or "set_key_queue" or "refresh_ticket" or "multi.activate" or "multi.create" or "multi.claim" or "multi.remove";
        return await managementScope.Run(id,token,operation,()=>HandleAsync(operation,request),mutation);
    }
    private async Task<object?> ManagedSpecialAsync(string operation,JsonElement args,ManagedServer binding)
    {
        var owner=binding.Runtime;var target=binding.Session;
        string Text(string name)=>args.TryGetProperty(name,out var value)?value.GetString()??"":"";
        switch(operation)
        {
            case "workbench.diagnostics":return await DiagnoseConnectionsAsync(JsonSerializer.SerializeToElement(new{}));
            case "workbench.connection":
                var profile=ServerProfiles.Get(owner.Id);
                return new{serverId=owner.Id,serverName=profile.Name,host=target.Host,connected=target.IsConnected,desktopReady=target.Server?.DesktopReady==true,apiRunning=owner.Access?.Running==true,apiConfigured=owner.Access?.Configured==true};
            case "connection.info":return new{host=target.Host,username=target.LoginUsername,port=target.Port};
            case "connection.reauthenticate":
                if(deploying||owner.Busy)throw new InvalidOperationException("请等待此服务器当前操作完成。");
                await target.ReauthenticateAsync(Text("password"),lifetime.Token);
                var saved=ServerProfiles.Get(owner.Id);ServerProfiles.Save(saved.Id,saved.Name,saved.Connection.Host,saved.Connection.Port,saved.Connection.Username,Text("password"));
                if(displayedServer==owner)LocalSecrets.Save(saved.Connection with{Password=Text("password")});
                return new{ready=true,mount=target.GetMountStatus()};
            case "host.status":return target.HostControlStatus;
            case "host.enable":
                if(!args.TryGetProperty("riskAccepted",out var risk)||risk.ValueKind!=JsonValueKind.True)throw new InvalidOperationException("请先阅读并确认本机远程控制权限说明。");
                if(deploying||owner.Busy)throw new InvalidOperationException("请等待此服务器当前操作完成。");
                hostControl??=WindowsHostControl.Acquire(ConnectionStateDirectory);
                var status=await hostControl.EnableAsync(target,Text("alias"),lifetime.Token,channelScope:Executor=="claude"?"":Executor);PublishRuntime(owner);return status;
            case "host.disable":
                if(deploying||owner.Busy)throw new InvalidOperationException("请等待此服务器当前操作完成。");
                if(owner.Access!=null)await owner.Access.StopAsync();
                owner.Retryable=false;owner.State="ssh";owner.Message="SSH已连接，本机访问已停用。";
                var disabled=hostControl==null?target.HostControlStatus:await hostControl.DisableForAsync(target,lifetime.Token);PublishRuntime(owner);return disabled;
            case "mount.status":return target.GetMountStatus();
            case "desktop.resolution.get":return ServerResolution(owner.Id);
            case "desktop.resolution.save":
                var resolution=new DesktopResolution(args.GetProperty("width").GetInt32(),args.GetProperty("height").GetInt32());
                new ClientPreferences(ServerProfiles.DataDirectory(dataDirectory,owner.Id)).SaveResolution(resolution);
                return clients.ResizeServerDesktop(target,resolution);
            default:throw new InvalidOperationException("未知服务器管理操作。");
        }
    }
    private DesktopResolution ServerResolution(string id)
    {
        string path=ServerProfiles.DataDirectory(dataDirectory,id);
        return File.Exists(Path.Combine(path,"desktop-resolution.json"))?new ClientPreferences(path).ReadResolution():preferences.ReadResolution();
    }
}
