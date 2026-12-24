using System.IO;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private bool personalConnecting;
    private Task<object>? personalConnectionTask;
    private string personalConnectionProfile="";
    private CancellationTokenSource? personalCancellation;
    private bool personalAutomatic;
    private static void ConnectionPhase(string stage,long started)
    {
        string? path=Environment.GetEnvironmentVariable("SAFECODE_CONNECTION_TRACE");if(string.IsNullOrWhiteSpace(path))return;
        try{File.AppendAllText(path,JsonSerializer.Serialize(new{pid=Environment.ProcessId,stage,elapsedMs=System.Diagnostics.Stopwatch.GetElapsedTime(started).TotalMilliseconds})+Environment.NewLine);}
        catch(Exception error)when(error is IOException or UnauthorizedAccessException or ArgumentException){}
    }
    private string personalState="disconnected",personalMessage="";
    private async Task<object> InitializePersonalServerAsync(string id)
    {
        if(ServerProfiles.Current?.Id!=id||session?.IsConnected!=true)throw new InvalidOperationException("请先连接这台服务器。");
        if(personalConnecting||deploying||maintenanceOperations>0)throw new InvalidOperationException("请等待当前操作完成。");
        personalConnecting=true;deploying=true;
        try
        {
            var result=await session.InitializePersonalEnvironmentAsync(lifetime.Token,Executor);
            personalState="disconnected";
            if(result.TryGetProperty("cloudcliKeyRequired",out var login)&&login.GetBoolean())
                return new{ready=false,state="login",message="请先在服务器上完成模型服务登录。",servers=ServerList()};
            return new{ready=false,state="initialized",message="初始化完成，请点击连接。",servers=ServerList()};
        }
        finally{personalConnecting=false;deploying=false;}
    }
    private Task<object> ConnectPersonalServerAsync(string id,bool consent,bool allowUnavailable,bool automatic=false)
    {
        if(personalConnectionTask is {IsCompleted:false})
        {
            if(personalConnectionProfile==id)return personalConnectionTask;
            throw new InvalidOperationException("正在切换另一台服务器，请稍候。");
        }
        personalConnectionProfile=id;
        return personalConnectionTask=ConnectPersonalServerCoreAsync(id,consent,allowUnavailable,automatic);
    }
    private async Task<object> ConnectPersonalServerCoreAsync(string id,bool consent,bool allowUnavailable,bool automatic)
    {
        using var cancellation=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        if(automatic)cancellation.CancelAfter(TimeSpan.FromSeconds(45));
        personalCancellation=cancellation;personalAutomatic=automatic;
        try
        {
            var switched=JsonSerializer.SerializeToElement(await SwitchServerAsync(id,allowUnavailable,cancellation.Token),JsonDefaults.Options);
            if(switched.TryGetProperty("requiresTrust",out _))return switched;
            WarmSavedServers();
            var value=GetServerRuntime(id);await ConnectRuntimePersonalAsync(value,consent,automatic);
            bool changed=switched.GetProperty("switched").GetBoolean();
            var profile=ServerProfiles.Get(id);
            return new{ready=value.Ready,state=value.State,message=value.Message,switched=changed,
                requiresLocalConsent=value.State=="consent",servers=ServerList(),cachedState=value.CachedState,
                keyStatus=value.Access?.CurrentStatus(),connection=new{profile.Connection.Host,profile.Connection.Username,profile.Connection.Port}};
        }
        finally
        {
            personalAutomatic=false;personalCancellation=null;
            if(displayedServer!=null)PublishRuntime(displayedServer);
            WarmSavedServers();
        }
    }
    private Task<object> ConnectRuntimePersonalAsync(ServerRuntime value,bool consent,bool automatic)
    {
        if(value.Ready)return Task.FromResult<object>(new{ready=true});
        return value.PersonalOperation.Run(()=>ConnectRuntimePersonalCoreAsync(value,consent,automatic));
    }
    private async Task<object> ConnectRuntimePersonalCoreAsync(ServerRuntime value,bool consent,bool automatic)
    {
        using var cancellation=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        if(automatic)cancellation.CancelAfter(TimeSpan.FromSeconds(45));
        var ct=cancellation.Token;value.Cancellation=cancellation;value.Automatic=automatic;value.Connecting=true;value.Retryable=false;value.LastAttempt=Environment.TickCount64;value.State="connecting";value.Message="正在恢复此服务器连接…";PublishRuntime(value);
        bool startedHost=false;SshSession? target=null;
        long started=System.Diagnostics.Stopwatch.GetTimestamp();ConnectionPhase("begin",started);
        ConnectionJournal.Write(Executor,value.Id,"restore_begin","none");
        try
        {
            await ConnectRuntimeSshAsync(value,ct);target=value.Session!;
            ConnectionPhase("ssh",started);
            var consentPath=Path.Combine(ServerProfiles.DataDirectory(dataDirectory,value.Id),"personal-local-consent");
            if(Executor=="antigravity"&&!File.Exists(consentPath)&&File.Exists(Path.Combine(ServerProfiles.DataDirectory(sharedDataDirectory,value.Id),"personal-local-consent")))File.WriteAllText(consentPath,"1");
            if(target.Server?.CloudReady!=true||target.Server.Statuses.GetValueOrDefault("account")!=true)
            {value.State="setup";value.Message="SSH已连接，模型环境待初始化。";return new{ready=false};}
            var gateway=target.Server.ConnectionOnly?JsonSerializer.SerializeToElement(new{installed=target.Server.GatewayInstalled}):await target.ReadPublicGatewayAsync(false,ct);
            if(gateway.TryGetProperty("installed",out var installed)&&installed.ValueKind==JsonValueKind.False)
            {value.State="setup";value.Message="SSH已连接，模型连接服务待初始化。";return new{ready=false};}
            if(!File.Exists(consentPath)&&!consent)
            {value.State="consent";value.Message="SSH已连接，请首次授权此服务器访问本机。";return new{ready=false};}
            if(consent)File.WriteAllText(consentPath,"1");
            var access=value.Access??=CreateRuntimeKeyAccess(value);
            var control=hostControl??=WindowsHostControl.Acquire(ConnectionStateDirectory);
            if(access.Running&&control.IsEnabledFor(target))
            {
                _=target.PersonalApiEndpoint();
                var hostTask=target.MaintainHostControlForChatAsync(ct);
                var stateTask=access.WorkbenchAsync("state",JsonSerializer.SerializeToElement(new{}),ct);
                await Task.WhenAll(hostTask,stateTask);
                value.CachedState=await stateTask;value.CachedStateAt=Environment.TickCount64;value.CachedStateHandoff=true;
                value.State="ready";value.Failures=0;value.Message="已就绪";ConnectionJournal.Write(Executor,value.Id,"restore_ready","none");return new{ready=true};
            }
            await access.StopAsync();
            if(!control.IsEnabledFor(target))
            {await control.EnableAsync(target,control.DefaultAlias,ct,allowInstall:!automatic,progress:stage=>ConnectionPhase(stage,started),channelScope:Executor=="claude"?"":Executor);startedHost=true;}
            else await target.MaintainHostControlForChatAsync(ct,true);
            var lease=target.CaptureVerifiedHostControl();
            bool Ready()=>ReferenceEquals(value.Session,target)&&!value.Removed&&control.IsEnabledFor(target)&&lease();
            string hostname=Environment.MachineName.Length<=48?Environment.MachineName:Environment.MachineName[..48];
            var result=await target.ConfigurePersonalConnectionAsync("windows",hostname,ct);
            if(result.TryGetProperty("setupRequired",out var required)&&required.GetBoolean())throw new InvalidOperationException("请先初始化服务器上的连接服务。");
            access.UsePersonalEndpoint(target.PersonalApiEndpoint,target.ResetPersonalApiForward);
            var binding=result.GetProperty("device");
            var device=new DesktopKeyAccess.DeviceBinding(binding.GetProperty("deviceId").GetString()!,binding.GetProperty("deviceProof").GetString()!,binding.GetProperty("alias").GetString()!,0,"");
            await access.EnablePersonalAsync(result.GetProperty("ticket").GetString()!,device,Ready,
                new(()=>Ready()?null:"此服务器的本机通道暂不可用，请恢复连接。",(force,token)=>target.MaintainHostControlForChatAsync(token,force),()=>target.HostNetworkGeneration),ct);
            value.CachedState=await access.WorkbenchAsync("state",JsonSerializer.SerializeToElement(new{}),ct);value.CachedStateAt=Environment.TickCount64;value.CachedStateHandoff=true;
            value.State="ready";value.Failures=0;value.Message="已就绪";File.WriteAllText(consentPath,"1");ConnectionPhase("ready",started);
            ConnectionJournal.Write(Executor,value.Id,"restore_ready","none");
            return new{ready=true};
        }
        catch(HostBridgeSetupRequiredException error){value.State="local_setup";value.Message=error.Message;return new{ready=false};}
        catch(Exception error)
        {
            ConnectionJournal.Write(Executor,value.Id,"restore_failed",DiagnosticTrace.ErrorKind(error));
            value.Failures++;value.Retryable=ConnectionErrors.CanRetry(error)&&!lifetime.IsCancellationRequested;
            value.RetryAfter=Environment.TickCount64+Math.Min(30000,5000*(1L<<Math.Min(value.Failures-1,3)));
            value.State=error is HostTrustRequiredException?"attention":"error";value.Message=ConnectionErrors.Describe(error);
            if(startedHost&&target!=null){if(value.Access!=null)await value.Access.StopAsync();if(hostControl!=null)await hostControl.DisableForAsync(target,CancellationToken.None,removeKey:false);}
            throw;
        }
        finally{value.Connecting=false;value.Automatic=false;value.Cancellation=null;PublishRuntime(value);}
    }
}
