using System.Diagnostics;
using System.IO;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private TaskCompletionSource<bool>? workspaceFlush;
    private string workspaceFlushToken="";
    private bool diagnosticRunning;

    private async Task FlushWorkspaceAsync()
    {
        if(browser.CoreWebView2==null)return;
        workspaceFlushToken=Guid.NewGuid().ToString("N");
        workspaceFlush=new(TaskCreationOptions.RunContinuationsAsynchronously);
        using var budget=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        budget.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            // Bound dispatch as well as the acknowledgement. The page must stay
            // visible until its IndexedDB transaction has completed.
            string script="(()=>{const app=window.pokeCodeWorkbench;if(typeof app?.flushSession!=='function')return false;"+
                "void app.flushSession("+JsonSerializer.Serialize(workspaceFlushToken)+");return true;})()";
            string dispatched=await browser.CoreWebView2.ExecuteScriptAsync(script).WaitAsync(budget.Token);
            if(dispatched=="false")return;
            if(dispatched!="true"||!await workspaceFlush.Task.WaitAsync(budget.Token))
                throw new IOException("草稿与工作现场尚未保存，请检查磁盘空间后重试退出。");
        }
        catch(OperationCanceledException)when(!lifetime.IsCancellationRequested)
        {
            throw new IOException("保存工作区未在 8 秒内得到确认，已取消退出。请检查草稿后重试。");
        }
        finally{workspaceFlush=null;workspaceFlushToken="";}
    }

    private sealed record ConnectionCheck(string Id,string Name,bool Ok,string Message,long ElapsedMs);

    private async Task<object> DiagnoseConnectionsAsync(JsonElement args)
    {
        var managed=managementScope.Request.Value;
        if(managed==null?diagnosticRunning:managed.Runtime.DiagnosticsRunning)throw new InvalidOperationException("此服务器的连接检测正在进行。");
        if(managed==null){diagnosticRunning=true;workbenchMutations++;}else managed.Runtime.DiagnosticsRunning=true;
        long epoch=serverEpoch;
        var target=RequestSession;var access=managed?.Runtime.Access??KeyAccess;
        async Task<ConnectionCheck> Check(string id,string name,Func<CancellationToken,Task<string>> probe)
        {
            var timer=Stopwatch.StartNew();
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(45));
            try{return new(id,name,true,await probe(deadline.Token),timer.ElapsedMilliseconds);}
            catch(Exception error)when(error is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or OperationCanceledException or UnauthorizedAccessException or Renci.SshNet.Common.SshException or System.Net.Sockets.SocketException or JsonException)
            {
                string message=error is OperationCanceledException?"检测超时，可稍后重试。":error.Message;
                return new(id,name,false,message.Length>600?message[..600]:message,timer.ElapsedMilliseconds);
            }
        }
        try
        {
            var ssh=Check("ssh","SSH",async ct=>
            {
                if(target?.IsConnected!=true)throw new InvalidOperationException("SSH 未连接，请恢复服务器连接。");
                string reply=await target.ExecuteTextAsync("printf safecode-diagnostic-ok",ct);
                if(reply.Trim()!="safecode-diagnostic-ok")throw new IOException("SSH 未返回预期响应。");
                return "服务器命令通道可用";
            });
            var local=Check("local","本机回连",async ct=>
            {
                if(target?.IsConnected!=true||hostControl?.IsEnabledFor(target)!=true)
                    throw new InvalidOperationException("本机回连尚未启用，请从账号面板连接并授权。");
                await target.MaintainHostControlForChatAsync(ct,true);
                if(!target.CaptureVerifiedHostControl()())throw new IOException(target.HostControlStatus.Message);
                return "服务器到本机的 SSH 通道已验证";
            });
            var model=Check("model","模型接口",async ct=>
            {
                if(!access.Running)throw new InvalidOperationException("模型接口未连接，请恢复服务器连接。");
                var result=await access.WorkbenchAsync("state",JsonSerializer.SerializeToElement(new{}),ct);
                if(managed==null&&epoch!=serverEpoch)throw new InvalidOperationException("服务器已切换，请重新检测。");
                localFiles.Observe(access,"state",result);
                int count=result.GetProperty("catalog").GetProperty("data").GetArrayLength();
                if(count==0)throw new InvalidOperationException("接口可达，但没有可用模型，请检查模型账号与配置。");
                return $"已读取 {count} 个模型选项";
            });
            var checks=await Task.WhenAll(ssh,local,model);
            ConnectionCheck? files=null;
            if(args.TryGetProperty("projectId",out _)||args.TryGetProperty("thread",out _))
                files=await Check("files","本机项目文件",async ct=>
                {
                    if(!localFiles.TryResolve(access,args,out var root))throw new InvalidOperationException("当前项目不是已确认的本机项目，请选择本机项目后检测。");
                    await LocalFilePreview.ReadAsync(root,JsonSerializer.SerializeToElement(new{action="list",path="",filter="",showHidden=false}),ct);
                    return "项目目录可直接读取";
                });
            return new{checkedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),checks=files==null?checks:checks.Append(files).ToArray()};
        }
        finally{if(managed==null){diagnosticRunning=false;workbenchMutations--;}else managed.Runtime.DiagnosticsRunning=false;}
    }

    private async Task<object> RepairLocalConnectionAsync()
    {
        if(personalConnecting||serverSwitching||diagnosticRunning)throw new InvalidOperationException("连接操作正在进行，请稍候。");
        var target=RequireSession();
        if(hostControl?.IsEnabledFor(target)!=true)throw new InvalidOperationException("请在账号面板恢复连接并完成本机授权。");
        workbenchMutations++;
        try
        {
            await target.MaintainHostControlForChatAsync(lifetime.Token,true);
            if(!target.CaptureVerifiedHostControl()())throw new InvalidOperationException(target.HostControlStatus.Message);
            return new{ok=true};
        }
        finally{workbenchMutations--;}
    }
}
