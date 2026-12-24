using PokeCode.Core;

namespace PokeCode.Desktop;

internal sealed record ManagedServer(ServerRuntime Runtime,SshSession Session,int Generation,string Token);

// A management page owns one explicit server. Request context flows across awaits,
// without replacing the server used by the chat or the background connections.
internal sealed class ServerManagementScope
{
    private ManagedServer? current;
    private long revision;
    private int writes;
    internal readonly AsyncLocal<ManagedServer?> Request=new();
    internal bool Busy=>writes>0;
    internal long BeginOpen(){if(Busy)throw new InvalidOperationException("请等待当前管理操作完成。");return ++revision;}
    internal ManagedServer CompleteOpen(long attempt,ServerRuntime owner)
    {
        if(attempt!=revision||Busy||owner.Removed||owner.Session is not {IsConnected:true} target)throw new InvalidOperationException("管理页面已变化，请重新打开。");
        return current=new(owner,target,owner.Generation,Guid.NewGuid().ToString("N"));
    }
    internal bool Close(string? token)
    {
        if(current!=null&&token!=current.Token)return false;
        if(Busy)throw new InvalidOperationException("当前操作正在处理，请完成后再离开。");
        revision++;current=null;return true;
    }
    internal async Task<object?> Run(string id,string token,string operation,Func<Task<object?>> action,bool mutation=true)
    {
        var target=current;
        if(!Allowed(operation))throw new InvalidOperationException("此操作不属于服务器管理。");
        if(target==null||target.Runtime.Id!=id||target.Token!=token||!Valid(target))throw new InvalidOperationException("此服务器管理连接已失效，请重新打开。");
        if(mutation)writes++;target.Runtime.EnvironmentOperations++;
        var prior=Request.Value;Request.Value=target;
        try
        {
            var value=await action();
            if(current!=target||!Valid(target))throw new InvalidOperationException("此服务器连接已变化，请重新打开管理页。");
            return value;
        }
        finally{Request.Value=prior;target.Runtime.EnvironmentOperations--;if(mutation)writes--;}
    }
    private static bool Valid(ManagedServer value)=>!value.Runtime.Removed&&value.Runtime.Generation==value.Generation&&ReferenceEquals(value.Session,value.Runtime.Session)&&value.Session.IsConnected;
    internal static bool Allowed(string operation)=>operation is
        "workbench.connection" or "workbench.diagnostics" or "connection.info" or "connection.reauthenticate" or "inspect" or "metrics" or "resources" or "environment.assess" or "deploy" or "job.resume" or
        "folder.create" or "folder.list" or "folder.cancel" or "account" or "account.change.status" or "account.draft.get" or "account.draft.save" or "deployment.settings.get" or "deployment.locale.save" or
        "desktop" or "desktop.resolution.get" or "desktop.resolution.save" or "cloud.install" or "cloud.open" or "cloud.expose" or
        "pokeCodeApi.refreshSubscription" or "pokeCodeApi.publicStatus" or "pokeCodeApi.install" or "pokeCodeApi.repair" or "pokeCodeApi.enablePublic" or "pokeCodeApi.attach" or "pokeCodeApi.manage" or
        "host.status" or "host.enable" or "host.disable" or "mount.settings" or "mount.status" or "mount.install" or "mount.apply" or "ip.info" or "ip.apply" or "socks.status" or "socks.probe" or "socks.enable" or "socks.disable";
}
