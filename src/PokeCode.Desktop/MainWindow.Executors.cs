using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private DesktopKeyAccess? ExecutorAccess(SshSession target)=>serverRuntimes.Values.FirstOrDefault(value=>ReferenceEquals(value.Session,target))?.Access;
    private async Task<ServerInfo> InspectExecutorAsync(SshSession target,CancellationToken ct)
    {
        var info=await target.RequestAsync<ServerInfo>("inspect",null,ct);
        if(Executor=="antigravity")
        {
            info.Statuses["antigravity"]=false;
            if(ExecutorAccess(target) is {Configured:true} access)
            {
                try
                {
                    var status=await access.WorkbenchAsync("action",JsonSerializer.SerializeToElement(new{action="executor-install-status"}),ct,allowInactive:true);
                    info.Statuses["antigravity"]=status.TryGetProperty("state",out var state)&&state.GetString()=="installed";
                }
                catch(InvalidOperationException){ }
            }
        }
        return info;
    }
    private async Task<ServerInfo> DeployAntigravityAsync(SshSession target,CancellationToken ct)
    {
        var access=ExecutorAccess(target);
        if(access is not {Configured:true})throw new InvalidOperationException("请先在工作空间连接此服务器，再安装 Antigravity。");
        var result=await access.WorkbenchAsync("action",JsonSerializer.SerializeToElement(new{action="executor-install"}),ct,allowInactive:true);
        string previous="";long started=Environment.TickCount64;
        while(true)
        {
            string state=result.GetProperty("state").GetString()??"",message=result.TryGetProperty("message",out var text)?text.GetString()??"":"";
            if(message!=previous){QueueLog("antigravity",message);previous=message;}
            if(state=="installed")return await InspectExecutorAsync(target,ct);
            if(state=="error")throw new InvalidOperationException(message);
            if(Environment.TickCount64-started>900000)throw new TimeoutException("Antigravity 安装等待超时，请重新检查状态。");
            await Task.Delay(700,ct);
            result=await access.WorkbenchAsync("action",JsonSerializer.SerializeToElement(new{action="executor-install-status"}),ct,allowInactive:true);
        }
    }
}
