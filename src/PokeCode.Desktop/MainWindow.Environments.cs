using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private async Task<object> ServerEnvironmentActionAsync(string action,string id)
    {
        var value=GetServerRuntime(id);
        if(value.EnvironmentOperations>0)throw new InvalidOperationException("此服务器正在处理操作，请稍候。");
        value.EnvironmentOperations++;
        try
        {
            value.ManuallyDisconnected=false;
            if(action=="restore")
            {
                value.AutoRestore=true;
                await ConnectRuntimePersonalAsync(value,false,false);
                return new{ready=value.Ready,state=value.State,message=value.Message,servers=ServerList()};
            }
            await ConnectRuntimeSshAsync(value,lifetime.Token);
            var target=value.Session!;
            if(action=="setupStatus")return new{status=await target.ReadPersonalSetupAsync(lifetime.Token,Executor),servers=ServerList()};
            if(action=="prepare")
            {
                if(value.Busy||deploying)throw new InvalidOperationException("请等待当前连接或部署结束后再准备环境。");
                var status=await target.ReadPersonalSetupAsync(lifetime.Token,Executor);
                if(!status.GetProperty("gatewayReady").GetBoolean())await target.InitializePersonalEnvironmentAsync(lifetime.Token,Executor);
                else if(Executor=="antigravity"&&!status.GetProperty("cliInstalled").GetBoolean())await target.DeployAsync("antigravity",null,ct:lifetime.Token);
                return new{status=await target.ReadPersonalSetupAsync(lifetime.Token,Executor),servers=ServerList()};
            }
            if(action=="check")await target.RefreshPersonalServerAsync(lifetime.Token);
            else if(action=="desktop")await clients.OpenDesktopAsync(target,lifetime.Token,ServerResolution(id),ServerProfiles.Get(id).Name);
            return new{ok=true,servers=ServerList()};
        }
        catch(HostTrustRequiredException error)
        {
            value.State="attention";value.Message="请确认服务器身份。";
            string token=Guid.NewGuid().ToString("N");pendingHostTrust=(token,error.Key);
            return new{requiresTrust=true,token,key=error.Key,servers=ServerList()};
        }
        finally{value.EnvironmentOperations--;PublishRuntime(value);}
    }
}
