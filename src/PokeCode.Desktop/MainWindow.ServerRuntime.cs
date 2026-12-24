using System.IO;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    internal bool UsesServer(string id)=>serverRuntimes.TryGetValue(id,out var value)&&(value.Session?.IsConnected==true||value.Busy);
    private readonly Dictionary<string,ServerRuntime> serverRuntimes=new();
    private ServerRuntime? displayedServer;
    private bool stoppingServers;
    private Task? warmingServers;
    private readonly SemaphoreSlim automaticServerSlots=new(4,4);

    private ServerRuntime GetServerRuntime(string id)
    {
        ServerProfiles.Get(id);
        if(!serverRuntimes.TryGetValue(id,out var value))serverRuntimes[id]=value=new(id);
        value.Access??=CreateRuntimeKeyAccess(value);return value;
    }
    private DesktopKeyAccess CreateRuntimeKeyAccess(ServerRuntime value)
    {
        string directory=Path.Combine(ServerProfiles.DataDirectory(dataDirectory,value.Id),"ssh-connection");
        Directory.CreateDirectory(directory);
        var access=new DesktopKeyAccess(directory,LocalSecrets.Protect,LocalSecrets.Unprotect,diagnostics:CanReportDiagnostics?services:null){Executor=Executor};
        access.UsePersonalEndpoint(()=>value.Session?.PersonalApiEndpoint()??throw new InvalidOperationException("请先连接此服务器。"),()=>value.Session?.ResetPersonalApiForward());
        return access;
    }
    private void CaptureDisplayedServer()
    {
        if(displayedServer==null)return;
        displayedServer.Session=session;displayedServer.Access=keyAccess;
    }
    private void DisplayServer(ServerRuntime value)
    {
        displayedServer=value;session=value.Session;keyAccess=value.Access;
        personalState=value.State;personalMessage=value.Message;personalConnecting=value.Connecting;
        personalAutomatic=value.Automatic;personalCancellation=value.Cancellation;
        hostControl?.Select(value.Session);
    }
    private string lastNotifiedRuntimeKey="";
    private void PublishRuntime(ServerRuntime value)
    {
        if(!ReferenceEquals(displayedServer,value))return;
        DisplayServer(value);
        if(browser.CoreWebView2==null||lifetime.IsCancellationRequested||IsAcceptance||exitInProgress)return;
        string key=$"{value.Id}:{value.Generation}:{value.State}:{value.Ready}";
        if(key==lastNotifiedRuntimeKey)return;
        lastNotifiedRuntimeKey=key;
        if(value.State is "ready" or "error" or "attention" or "consent" or "setup" or "local_setup" or "disconnected")
        {
            bool ready=value.Ready;
            _=Dispatcher.InvokeAsync(async()=>{
                if(!ReferenceEquals(displayedServer,value)||key!=lastNotifiedRuntimeKey||exitInProgress)return;
                string script=ready?$"void window.pokeCodeWorkbench?.transportReady({JsonSerializer.Serialize(value.Id)});"
                    :"void window.pokeCodeWorkbench?.refresh();";
                try{if(browser.CoreWebView2!=null&&!lifetime.IsCancellationRequested)await browser.CoreWebView2.ExecuteScriptAsync(script);}
                catch(Exception error)when(error is InvalidOperationException or OperationCanceledException){}
            });
        }
    }
    private Task<ServerInfo> ConnectRuntimeSshAsync(ServerRuntime value,CancellationToken ct)
    {
        if(value.Session?.IsConnected==true&&value.Session.Server is {} ready)return Task.FromResult(ready);
        return value.SshOperation.Run(async()=>
        {
            if(value.Removed||stoppingServers)throw new OperationCanceledException(ct);
            var profile=ServerProfiles.Get(value.Id);value.LastAttempt=Environment.TickCount64;
            if(value.Session is {} old)
            {
                if(old.HasHostControl)
                {
                    await old.MaintainHostControlForChatAsync(ct);
                    if(old.IsConnected&&old.Server is {} restored)return restored;
                    if(hostControl!=null)await hostControl.DisableForAsync(old,ct,removeKey:false);
                }
                if(value.Access!=null)await value.Access.StopAsync();
                await Task.Run(old.Dispose);
            }
            var candidate=new SshSession(ConnectionStateDirectory);
            candidate.ConnectionFault+=(stage,errorType)=>ConnectionJournal.Write(Executor,value.Id,stage,errorType);
            candidate.Log+=line=>QueueLog("connection","["+profile.Name+"] "+line);
            candidate.DirectoryLog+=line=>QueueLog("folder","["+profile.Name+"] "+line);
            try
            {
                var server=await candidate.ConnectAsync(profile.Connection,_=>false,ct,probeEgress:false,fastStartup:true);
                if(value.Removed||stoppingServers)throw new OperationCanceledException(ct);
                value.Session=candidate;RestorePorts(value.Id,candidate);value.Generation++;PublishRuntime(value);return server;
            }
            catch{candidate.Dispose();throw;}
        });
    }
    private void WarmSavedServers()
    {
        if(IsAcceptance||stoppingServers||exitRequested||exitInProgress||warmingServers is {IsCompleted:false})return;
        warmingServers=WarmSavedServersAsync();
    }
    private async Task WarmSavedServersAsync()
    {
        var pending=new List<Task>();
        foreach(var value in serverRuntimes.Values.ToArray())
        {
            if(stoppingServers||lifetime.IsCancellationRequested)return;
            if(!value.AutoRestore||value.ManuallyDisconnected||value.Ready||value.Busy||value.EnvironmentOperations>0||value.Removed)continue;
            if(value.State=="ready"){value.Retryable=true;value.RetryAfter=0;}
            if(value.LastAttempt>0&&(!value.Retryable||Environment.TickCount64<value.RetryAfter))continue;
            pending.Add(RestoreAutomaticServerAsync(value));
        }
        await Task.WhenAll(pending);
    }
    private async Task RestoreAutomaticServerAsync(ServerRuntime value)
    {
        try
        {
            await automaticServerSlots.WaitAsync(lifetime.Token);
            try
            {
                if(stoppingServers||value.Removed||value.ManuallyDisconnected)return;
                await ConnectRuntimePersonalAsync(value,false,true);
            }
            finally{automaticServerSlots.Release();}
        }
        catch(Exception error)
        {
            if(stoppingServers||value.Removed||value.ManuallyDisconnected)return;
            value.State=error is HostTrustRequiredException?"attention":"error";
            value.Message=ConnectionErrors.Describe(error);PublishRuntime(value);
        }
    }
    private async Task PrepareDisconnectAsync(ServerRuntime value,CancellationToken ct)
    {
        value.ManuallyDisconnected=true;value.Cancellation?.Cancel();
        if(value.PersonalOperation.Current is {IsCompleted:false} pending)try{await pending.WaitAsync(ct);}catch(OperationCanceledException){}catch{}
        if(value.Access!=null)await value.Access.StopAsync();
        if(value.Session is {HasMounts:true} mounted)await mounted.UnmountAsync(ct);
    }
    private async Task DisconnectServerRuntimeAsync(ServerRuntime value,CancellationToken ct,bool removeAuthorization=false)
    {
        await PrepareDisconnectAsync(value,ct);
        if(value.Session is {} target)
        {
            if(hostControl?.IsEnabledFor(target)==true)await hostControl.DisableForAsync(target,ct,removeKey:removeAuthorization);
            await Task.Run(target.Dispose,ct);value.Session=null;
        }
        value.Generation++;value.State="disconnected";value.Message="已断开连接";value.CachedState=null;
        PublishRuntime(value);
    }
    private async Task StopServerRuntimesAsync(CancellationToken ct)
    {
        stoppingServers=true;CaptureDisplayedServer();
        foreach(var value in serverRuntimes.Values.ToArray())value.Cancellation?.Cancel();
        if(warmingServers is {IsCompleted:false} warm)try{await warm.WaitAsync(ct);}catch(OperationCanceledException){}catch{}
        var runtimes=serverRuntimes.Values.ToArray();
        await Task.WhenAll(runtimes.Select(value=>PrepareDisconnectAsync(value,ct)));
        var targets=runtimes.Select(value=>value.Session).OfType<SshSession>().Distinct().ToArray();
        if(hostControl!=null)await hostControl.ReleaseWindowAsync(targets,ct);
        await Task.WhenAll(targets.Select(t=>Task.Run(t.Dispose,ct)));
        foreach(var value in runtimes){value.Session=null;value.Generation++;value.CachedState=null;}
    }
}
