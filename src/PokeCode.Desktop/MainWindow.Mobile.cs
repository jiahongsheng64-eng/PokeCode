using System.IO;
using System.Text.Json;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private string PairPath=>Path.Combine(ConnectionStateDirectory,"phone-pair.dpapi");
    private readonly SemaphoreSlim mobileGate=new(1,1);
    private string? mobileError;
    private MobileRelay? phoneRelay;
    private string? relayAddress;
    private string PhoneRelayDisabled=>Path.Combine(ConnectionStateDirectory,"phone-relay.disabled");
    private void DisconnectPhoneRelay()
    {
        phoneRelay?.Dispose();phoneRelay=null;
    }
    private bool CanRelay()=>relayAddress!=null&&ServerProfiles.Current?.Connection.Host==relayAddress&&!File.Exists(PhoneRelayDisabled);
    private void UpdatePhoneRelay()
    {
        var selected=ServerProfiles.Current;
        if(mobile is not {Paired:true} host||selected==null||host.Server!=selected.Id||!CanRelay()||
           exitInProgress||serverSwitching||session is not {IsConnected:true} ssh||
           ssh.Host!=relayAddress||string.IsNullOrEmpty(ssh.Fingerprint))
        {DisconnectPhoneRelay();return;}
        if(phoneRelay?.LocalPort==host.RelayTarget&&phoneRelay.Fingerprint==ssh.Fingerprint)return;
        DisconnectPhoneRelay();
        var c=selected.Connection;
        phoneRelay=new MobileRelay(c.Host,c.Port,c.Username,c.Password,ssh.Fingerprint,host.RelayTarget);
    }
    private async Task WatchPhoneAsync()
    {
        if(Executor!="claude"||IsAcceptance)return;
        var token=lifetime.Token;
        try
        {
            string path=Path.Combine(AppContext.BaseDirectory,"mobile-relay.txt");
            if(File.Exists(path)&&System.Net.IPAddress.TryParse(File.ReadAllText(path).Trim(),out var address))
                relayAddress=address.ToString();
        }
        catch(IOException){mobileError="无法读取中继设置。";}
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(4));
        try
        {
            do
            {
                await mobileGate.WaitAsync(token);
                try
                {
                    if(mobile is {Paired:true} live && MobileHost.ResolveAddress(live.Preferred)!=live.Address)
                    {
                        DisconnectPhoneRelay();mobile=null;await live.StopAsync();
                    }
                    if(mobile==null&&File.Exists(PairPath))
                    {
                        var saved=JsonSerializer.Deserialize<MobileHost.Pair>(LocalSecrets.Unprotect(File.ReadAllBytes(PairPath)))!;
                        await StartPhoneAsync(MobileHost.ResolveAddress(saved.Address),saved.Server,saved);
                    }
                    UpdatePhoneRelay();
                }
                catch(Exception) when(!token.IsCancellationRequested){mobileError="手机通道暂不可用，正在重试。";}
                finally{mobileGate.Release();}
            }while(await timer.WaitForNextTickAsync(token));
        }
        catch(OperationCanceledException) when(token.IsCancellationRequested){}
        finally{DisconnectPhoneRelay();}
    }
    private async Task StartPhoneAsync(string ip,string id,MobileHost.Pair? prior)
    {
        MobileHost? host=null;
        host=new MobileHost(ip,id,(op,body)=>Dispatcher.InvokeAsync(()=>PhoneCallAsync(host!,op,body)).Task.Unwrap(),prior);
        try
        {
            await host.StartAsync(lifetime.Token);
            lifetime.Token.ThrowIfCancellationRequested();
            mobile=host;
            mobileError=null;
        }
        catch {host.Dispose();throw;}
    }

    private async Task<object> MobileSettingsAsync(string op,JsonElement args)
    {
        await mobileGate.WaitAsync(lifetime.Token);
        try
        {
            var profile=ServerProfiles.Current;
            switch(op)
            {
                case "mobile.start":
                    if(mobile!=null||File.Exists(PairPath))throw new InvalidOperationException("请先取消原配对。");
                    if(profile==null||!KeyAccess.Running||serverSwitching)throw new InvalidOperationException("请先连接服务器。");
                    await StartPhoneAsync(args.GetProperty("address").GetString()!,profile.Id,null);
                    break;
                case "mobile.approve":
                    if(mobile==null||mobile.Server!=profile?.Id)throw new InvalidOperationException("请切回原服务器。");
                    mobile.Approve(args.GetProperty("code").GetString()!,args.GetProperty("write").GetBoolean(),pair=>{
                        var bytes=LocalSecrets.Protect(JsonSerializer.SerializeToUtf8Bytes(pair));
                        File.WriteAllBytes(PairPath+".new",bytes);
                        File.Move(PairPath+".new",PairPath,false);
                    });
                    break;
                case "mobile.stop":
                    DisconnectPhoneRelay();
                    if(mobile!=null)await mobile.StopAsync();
                    mobile=null;
                    File.Delete(PairPath);mobileError=null;
                    break;
                case "mobile.relay":
                    if(args.GetProperty("enabled").GetBoolean())File.Delete(PhoneRelayDisabled);
                    else File.WriteAllText(PhoneRelayDisabled,"off");
                    UpdatePhoneRelay();
                    break;
                case "mobile.status":break;
                default:throw new InvalidOperationException("不支持的手机操作。");
            }
            return new {state=mobile?.Status(),addresses=MobileHost.Addresses().ToArray(),server=profile?.Name,
                relay=relayAddress==null||relayAddress!=profile?.Connection.Host?"none":!CanRelay()?"off":phoneRelay?.Ready==true?"ready":"connecting",
                mismatch=mobile!=null&&profile?.Id!=mobile.Server,error=mobileError};
        }
        finally{mobileGate.Release();}
    }

    private async Task<object> PhoneCallAsync(MobileHost owner,string op,JsonElement body)
    {
        void Check()
        {
            if(!ReferenceEquals(mobile,owner)||!owner.Permits(op is "turn" or "create" or "stop")||
                owner.Server!=ServerProfiles.Current?.Id||serverSwitching||personalConnecting||exitInProgress||
                !KeyAccess.Running||session?.IsConnected!=true)throw new InvalidOperationException();
        }
        async Task<JsonElement> Send(string action,object args)
        {
            Check();
            var fields=JsonSerializer.SerializeToElement(args).EnumerateObject().ToDictionary(p=>p.Name,p=>(object)p.Value);
            fields["_server"]=owner.Server;fields["_executor"]="claude";
            var value=(JsonElement)(await HandleAsync("workbench."+action,JsonSerializer.SerializeToElement(fields)))!;
            Check();
            return value;
        }
        string Id(string key)=>body.GetProperty(key).GetGuid().ToString("D");
        if(op=="state")
        {
            var s=await Send("state",new {});
            return new {server=ServerProfiles.Current!.Name,write=owner.Permits(true),
                threads=s.GetProperty("threads"),projects=s.GetProperty("projects"),catalog=s.GetProperty("catalog")};
        }
        if(op=="create")
        {
            var name=(body.GetProperty("title").GetString()??"").Trim();
            if(name.Length is <1 or >100)throw new FormatException();
            return await Send("create",new {id=Id("id"),projectId=Id("projectId"),title=name});
        }
        var thread=Id("thread");
        if(op=="events")
        {
            var after=body.GetProperty("after").GetInt64();
            if(after<0)throw new FormatException();
            var page=await Send("events",new {thread,after,snapshot="true"});
            var run=page.GetProperty("run");
            return new {events=page.GetProperty("events"),cursor=page.GetProperty("cursor"),hasMore=page.GetProperty("hasMore"),
                reset=page.TryGetProperty("reset",out var reset)&&reset.GetBoolean(),
                run=run.ValueKind==JsonValueKind.Object?new {id=run.GetProperty("id"),status=run.GetProperty("status")}:null,
                queue=page.GetProperty("queue"),queuePaused=page.GetProperty("queuePaused"),pendingQuestions=page.GetProperty("pendingQuestions")};
        }
        if(op=="stop")return await Send("stop",new {thread,run=Id("run")});
        if(op=="receipt")return await Send("receipt",new {thread,run=Id("run")});
        if(op!="turn")throw new FormatException();
        var requestId=Id("requestId");
        var text=(body.GetProperty("text").GetString()??"").Trim();
        if(body.TryGetProperty("answer",out var answer))
        {
            var id=answer.GetProperty("id").GetString();
            bool approved=answer.GetProperty("approved").GetBoolean();
            if(string.IsNullOrEmpty(id)||id.Length>256)throw new FormatException();
            return await Send("turn",new {thread,requestId,answer=new {id,declined=!approved,value=new {approved}}});
        }
        if(text.Length is <1 or >16000)throw new FormatException();
        // Inherit the desktop thread's account, model, project and permissions.
        return await Send("turn",new {thread,requestId,text,delivery="queue"});
    }
}
