using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Security;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Runtime.Versioning;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using PokeCode.Core;
using Ticket = PokeCode.Core.PublicGatewayTicket;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Hosting;

namespace PokeCode.Desktop;

internal sealed class WorkbenchSubmissionException(string receiptState,string message,Exception? inner=null) : IOException(message,inner)
{
    internal string ReceiptState { get; } = receiptState;
}

// Claude receives a device-local bearer. Only PokeCode holds the remote bearer and TLS pin.
internal sealed class DesktopKeyAccess(string dataDirectory, Func<byte[],byte[]> protect,
    Func<byte[],byte[]> unprotect, string? profileDirectory=null,ClientServices? diagnostics=null,
    string? windowsPolicyPath=null) : IDisposable
{
    private readonly ClientServices? _diagnostics=diagnostics;
    private readonly string? _windowsPolicyPath=windowsPolicyPath;
    internal string Executor { get; init; }="claude";
    private Func<Uri>? personalEndpoint;
    private Action? resetPersonalEndpoint;
    private bool personalActive;
    private long? personalStartedAt;
    private DevicePath? personalDevicePath;
    internal void UsePersonalEndpoint(Func<Uri> endpoint,Action? reset=null){personalEndpoint=endpoint;resetPersonalEndpoint=reset;}
    internal async Task<object> EnablePersonalAsync(string code,DeviceBinding device,Func<bool> hostReady,DevicePath path,CancellationToken ct)
    {
        var ticket=Ticket.Parse(code);
        await gate.WaitAsync(ct);
        try
        {
            if(personalEndpoint==null||!hostReady())throw new InvalidOperationException("SSH 本机通道尚未就绪。");
            using var client=Remote(ticket);
            // The catalog changes only on explicit refresh; workbench state below still validates API/device access.
            if(Executor=="claude"&&new WorkbenchModelCache(dataDirectory).Read(WorkbenchModelCache.Scope(ticket))==null)
                await FetchModelCatalogAsync(client,ct);
            await path.Check(false,ct);
            if(!hostReady())throw new InvalidOperationException("SSH 本机通道已断开。");
            Save(new Saved(ticket,"",0,"","",null,Device:device,SshOnly:true));
            personalDevicePath=path;personalStartedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();personalActive=true;
            return Status();
        }
        finally{gate.Release();}
    }

    internal sealed record DeviceBinding(string DeviceId,string DeviceProof,string Alias,int Port,string PublicKey);
    private sealed record Saved(Ticket Remote,string Local,int Port,string Profile,string Previous,JsonNode? Hybrid,bool CreatedMeta=false,
        DeviceBinding? Device=null,bool UnbindPending=false,bool SshOnly=false);
    internal sealed record DevicePath(Func<string?> Problem,Func<bool,CancellationToken,Task> Check,Func<int> Generation);
    internal sealed record ConnectionState(long? StartedAt,bool ClientConnected,string? DeviceProblem,string? RequestError);
    internal ConnectionState ConnectionStatus
    {
        get
        {
            return personalActive?new(personalStartedAt,true,personalDevicePath?.Problem(),null):new(null,false,null,null);
        }
    }
    private readonly SemaphoreSlim gate=new(1);
    private string StatePath=>Path.Combine(dataDirectory,"desktop-key.state");
    private static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web);
    internal bool Running=>personalActive;
    internal long? StartedAt=>personalActive?personalStartedAt:null;
    internal bool ReusesHostControl=>false;
    internal bool Configured=>File.Exists(StatePath);
    internal async Task<JsonElement> CachedWorkbenchModelsAsync(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            if(!Configured)return WorkbenchModelCache.FromProfile("",null);
            var saved=Load();var scope=WorkbenchModelCache.Scope(saved.Remote);
            var cached=new WorkbenchModelCache(dataDirectory).Read(scope);if(cached is {} result)return result;
            if(Executor=="antigravity")return WorkbenchModelCache.FromProfile(scope,null);
            var path=Path.Combine(Library(saved),saved.Profile+".json");
            var rows=File.Exists(path)?JsonNode.Parse(File.ReadAllBytes(path))?["inferenceModels"]:null;
            return WorkbenchModelCache.FromProfile(scope,rows);
        }
        catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException or CryptographicException or InvalidOperationException){return WorkbenchModelCache.FromProfile("",null);}
        finally{gate.Release();}
    }
    private static bool HasSocketOrIoCause(Exception error)
    {
        for(Exception? cause=error.InnerException;cause!=null;cause=cause.InnerException)
            if(cause is SocketException or IOException)return true;
        return false;
    }
    private static bool IsTransientWorkbenchTransport(Exception error)
    {
        for(Exception? cause=error;cause!=null;cause=cause.InnerException)
            if(cause is System.Security.Authentication.AuthenticationException or CryptographicException)return false;
        if(error is HttpRequestException http)
        {
            if(http.HttpRequestError is HttpRequestError.ConfigurationLimitExceeded or HttpRequestError.UserAuthenticationError)return false;
            if(http.HttpRequestError==HttpRequestError.SecureConnectionError)return HasSocketOrIoCause(http);
            return http.StatusCode is null || (int)http.StatusCode is 502 or 503 or 504;
        }
        if(error is SocketException)return true;
        return error is IOException and not (FileNotFoundException or DirectoryNotFoundException or PathTooLongException);
    }
    private static bool ShouldResetPersonalForward(Exception error)
    {
        if(error is HttpRequestException {HttpRequestError:HttpRequestError.ConnectionError})return true;
        for(Exception? cause=error;cause!=null;cause=cause.InnerException)
            if(cause is SocketException)return true;
        return false;
    }
    private async Task<JsonElement> SendWorkbenchOnceAsync(Saved saved,string executor,string action,JsonElement args,bool get,bool readOnly,bool forceFresh,TimeSpan timeout,CancellationToken ct)
    {
        var (client,transportKey,pooled)=RemoteWorkbench(saved.Remote,reuse:!forceFresh);
        using(client)
        {
            if(readOnly)client.MaxResponseContentBufferSize=8*1024*1024;
            if(action is "artifact" or "resource" or "action" or "queueItem")client.MaxResponseContentBufferSize=32*1024*1024;
            client.DefaultRequestHeaders.Add("X-SafeCode-Device",saved.Device!.DeviceId);
            client.DefaultRequestHeaders.Add("X-SafeCode-Device-Proof",saved.Device.DeviceProof);
            client.DefaultRequestHeaders.Add("X-SafeCode-Executor",executor);
            var path="/v1/workbench/"+action;
            if(get&&args.ValueKind==JsonValueKind.Object)
            {
                var query=args.EnumerateObject().Where(p=>p.Name!="_executor").Select(p=>Uri.EscapeDataString(p.Name)+"="+Uri.EscapeDataString(p.Value.ToString()));
                path+="?"+string.Join("&",query);
            }
            using var request=new HttpRequestMessage(get?HttpMethod.Get:HttpMethod.Post,path);
            // The gateway closes non-sync HTTP connections after replying; requesting Connection: close
            // prevents SocketsHttpHandler from returning a server-closed socket to the pool while still
            // retaining TLS session resumption on the shared handler.
            request.Headers.ConnectionClose=true;
            if(!get)request.Content=new StringContent(args.GetRawText(),Encoding.UTF8,"application/json");
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);deadline.CancelAfter(timeout);
            try
            {
                using var response=await client.SendAsync(request,deadline.Token).ConfigureAwait(false);
                if(response.StatusCode==HttpStatusCode.NotFound)
                    throw new InvalidOperationException("此网关还未安装聊天工作台模块，请先更新个人版网关。");
                using var document=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(deadline.Token).ConfigureAwait(false));
                if(!response.IsSuccessStatusCode)
                {
                    string message=document.RootElement.TryGetProperty("error",out var error)&&error.TryGetProperty("message",out var text)
                        ?text.GetString()??"工作台请求失败。":"工作台请求失败（HTTP "+(int)response.StatusCode+"）。";
                    if((int)response.StatusCode is 429 or 502 or 503 or 504)
                        throw new HttpRequestException(message,null,response.StatusCode);
                    throw new InvalidOperationException(message);
                }
                return document.RootElement.Clone();
            }
            catch(Exception error)when(!ct.IsCancellationRequested&&(IsTransientWorkbenchTransport(error)||error is OperationCanceledException))
            {
                if(pooled!=null)InvalidateTransport(transportKey,pooled);
                if(ShouldResetPersonalForward(error))try{resetPersonalEndpoint?.Invoke();}catch{}
                throw;
            }
        }
    }
    private sealed record TurnReceiptCheck(bool Reachable,bool Received,bool Canceled,string? Status,bool Queued);
    private async Task<TurnReceiptCheck> VerifyTurnReceiptAsync(Saved saved,string executor,string thread,string run,CancellationToken ct)
    {
        try
        {
            var probe=JsonSerializer.SerializeToElement(new{thread,run});
            var value=await SendWorkbenchOnceAsync(saved,executor,"receipt",probe,true,true,forceFresh:true,TimeSpan.FromSeconds(10),ct).ConfigureAwait(false);
            bool received=value.TryGetProperty("received",out var r)&&r.ValueKind==JsonValueKind.True;
            bool canceled=value.TryGetProperty("canceled",out var c)&&c.ValueKind==JsonValueKind.True;
            bool queued=value.TryGetProperty("queued",out var q)&&q.ValueKind==JsonValueKind.True;
            string? status=value.TryGetProperty("status",out var s)&&s.ValueKind==JsonValueKind.String?s.GetString():null;
            return new(true,received,canceled,status,queued);
        }
        catch(InvalidOperationException)
        {
            // Older gateways without /v1/workbench/receipt return 404; fall back to /v1/workbench/events.
        }
        catch(Exception error)when(!ct.IsCancellationRequested&&(IsTransientWorkbenchTransport(error)||error is OperationCanceledException or JsonException))
        {
            return new(false,false,false,null,false);
        }
        try
        {
            var probe=JsonSerializer.SerializeToElement(new{thread,after=2147483647});
            var data=await SendWorkbenchOnceAsync(saved,executor,"events",probe,true,true,forceFresh:true,TimeSpan.FromSeconds(10),ct).ConfigureAwait(false);
            if(data.TryGetProperty("run",out var active)&&active.ValueKind==JsonValueKind.Object&&active.TryGetProperty("id",out var activeId)&&activeId.GetString()==run)
            {
                string? status=active.TryGetProperty("status",out var s)&&s.ValueKind==JsonValueKind.String?s.GetString():"pending";
                return new(true,true,status is "canceled" or "withdrawn",status,status=="pending");
            }
            if(data.TryGetProperty("queue",out var queue)&&queue.ValueKind==JsonValueKind.Array)
                foreach(var item in queue.EnumerateArray())
                    if(item.ValueKind==JsonValueKind.Object&&item.TryGetProperty("id",out var qid)&&qid.GetString()==run)
                        return new(true,true,false,"pending",true);
            if(data.TryGetProperty("metadata",out var metadata)&&metadata.ValueKind==JsonValueKind.Object&&metadata.TryGetProperty(run,out _))
                return new(true,true,false,"completed",false);
            return new(true,false,false,null,false);
        }
        catch(Exception error)when(!ct.IsCancellationRequested&&(IsTransientWorkbenchTransport(error)||error is OperationCanceledException or JsonException or InvalidOperationException))
        {
            return new(false,false,false,null,false);
        }
    }
    private static bool UsesWorkbenchGet(string action) =>
        action is "state" or "thread" or "events" or "watch" or "artifact" or "resource" or "history" or "queueItem" or "usage" or "receipt";

    internal static bool IsAccountRead(string action, JsonElement args) =>
        action=="accounts" && args.ValueKind==JsonValueKind.Object &&
        args.TryGetProperty("action",out var accountAction) && accountAction.ValueKind==JsonValueKind.String &&
        accountAction.GetString() is "list" or "usage" or "status" or "login-status";

    internal static bool IsWorkbenchRead(string action, JsonElement args) =>
        action=="cachedModels" || UsesWorkbenchGet(action) || IsAccountRead(action,args);

    internal async Task<JsonElement> WorkbenchAsync(string action,JsonElement args,CancellationToken ct,bool allowInactive=false)
    {
        if(action=="cachedModels")return await CachedWorkbenchModelsAsync(ct);
        bool get=UsesWorkbenchGet(action);
        if(!get&&action is not ("accounts" or "create" or "update" or "turn" or "stop" or "files" or "queue" or "projects" or "directories" or "action"))
            throw new InvalidOperationException("未知工作台操作。");
        bool urgentControl=action=="stop"||action=="queue"&&args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("action",out var queueAction)&&queueAction.GetString() is "now" or "pause" or "cancel"
            ||action=="turn"&&args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("delivery",out var delivery)&&delivery.GetString()=="now";
        // Reading server history/status/quota does not execute anything on the local machine.
        // The reverse SSH guard maintains that channel independently; a slow identity
        // probe must not stall every history poll or quota refresh and masquerade as a lost API link.
        bool readOnly=IsWorkbenchRead(action,args);
        bool idempotentCreate=action=="create"&&args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("id",out var createId)&&createId.ValueKind==JsonValueKind.String&&!string.IsNullOrWhiteSpace(createId.GetString());
        if(!readOnly&&!urgentControl&&personalActive&&personalDevicePath!=null)await personalDevicePath.Check(false,ct);
        bool refreshModels=action=="state"&&args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("refreshModels",out var refreshFlag)&&refreshFlag.ValueKind==JsonValueKind.True;
        Saved saved;
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if(!Running&&!allowInactive&&!refreshModels&&!urgentControl)throw new InvalidOperationException("请先在账号面板连接服务器。");
            saved=Load();
            if(saved.UnbindPending||saved.Device==null)throw new InvalidOperationException("请先恢复本机设备连接。");
        }
        finally{gate.Release();}
        string executor=Executor;
        if(args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("_executor",out var provider)&&provider.GetString()!=executor)throw new InvalidOperationException("工作模式已变化，请返回对应窗口继续。");
        if(executor is not ("claude" or "antigravity"))throw new InvalidOperationException("未知工作模式。");
        JsonElement answer;
        try
        {
            answer=await SendWorkbenchOnceAsync(saved,executor,action,args,get,readOnly,forceFresh:false,TimeSpan.FromSeconds(35),ct).ConfigureAwait(false);
        }
        catch(Exception error)when(!ct.IsCancellationRequested&&(readOnly||idempotentCreate)&&IsTransientWorkbenchTransport(error))
        {
            await Task.Delay(150,ct).ConfigureAwait(false);
            answer=await SendWorkbenchOnceAsync(saved,executor,action,args,get,readOnly,forceFresh:true,TimeSpan.FromSeconds(35),ct).ConfigureAwait(false);
        }
        catch(Exception error)when(!ct.IsCancellationRequested&&action=="turn"&&(IsTransientWorkbenchTransport(error)||error is OperationCanceledException))
        {
            string? thread=args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("thread",out var tProp)&&tProp.ValueKind==JsonValueKind.String?tProp.GetString():null;
            string? requestId=args.ValueKind==JsonValueKind.Object&&args.TryGetProperty("requestId",out var rProp)&&rProp.ValueKind==JsonValueKind.String?rProp.GetString():null;
            if(string.IsNullOrWhiteSpace(thread)||string.IsNullOrWhiteSpace(requestId))throw;
            var check=await VerifyTurnReceiptAsync(saved,executor,thread,requestId,ct).ConfigureAwait(false);
            if(check.Received)
            {
                answer=JsonSerializer.SerializeToElement(new{run=requestId,status=check.Status??"pending",queued=check.Queued,duplicate=true,verifiedReceipt=true});
            }
            else if(check.Canceled)
            {
                throw new InvalidOperationException("这条消息已取消，未重新发送",error);
            }
            else if(!check.Reachable)
            {
                throw new WorkbenchSubmissionException("uncertain","发送连接中断，暂无法向服务器核对回执。请先核对回执，避免重复执行。",error);
            }
            else if(IsTransientWorkbenchTransport(error))
            {
                // Server is reachable and authoritatively confirmed requestId was not received;
                // retry once on a fresh connection with the same idempotent requestId.
                try
                {
                    answer=await SendWorkbenchOnceAsync(saved,executor,action,args,get,readOnly,forceFresh:true,TimeSpan.FromSeconds(35),ct).ConfigureAwait(false);
                }
                catch(Exception retryError)when(!ct.IsCancellationRequested&&(IsTransientWorkbenchTransport(retryError)||retryError is OperationCanceledException))
                {
                    var recheck=await VerifyTurnReceiptAsync(saved,executor,thread,requestId,ct).ConfigureAwait(false);
                    if(recheck.Received)
                        answer=JsonSerializer.SerializeToElement(new{run=requestId,status=recheck.Status??"pending",queued=recheck.Queued,duplicate=true,verifiedReceipt=true});
                    else if(recheck.Reachable)
                        throw new WorkbenchSubmissionException("not_received","与服务器网关的连接中断；已核对服务器回执，确认该消息未送达且未执行，可安全重试。",retryError);
                    else
                        throw new WorkbenchSubmissionException("uncertain","发送连接中断，暂无法向服务器核对回执。请先核对回执，避免重复执行。",retryError);
                }
            }
            else
            {
                throw new WorkbenchSubmissionException("not_received","发送超时；已核对服务器回执，确认该消息未送达且未执行，可安全重试。",error);
            }
        }
        if(action=="state")
        {
            await gate.WaitAsync(ct);
            try
            {
                if(!Configured||WorkbenchModelCache.Scope(Load().Remote)!=WorkbenchModelCache.Scope(saved.Remote))
                    throw new InvalidOperationException("模型服务已变更，请重新读取模型列表。");
                try{new WorkbenchModelCache(dataDirectory).Save(WorkbenchModelCache.Scope(saved.Remote),answer,refreshModels);}
                catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException)
                {if(refreshModels)throw new InvalidOperationException("模型已获取但保存失败，请检查本机数据目录权限后重试。",e);}
            }
            finally{gate.Release();}
        }
        return answer;
    }
    private string Library(Saved? saved=null)
    {
        if(profileDirectory!=null)return profileDirectory;
        if(OperatingSystem.IsWindows() && saved!=null)
        {
            foreach(var library in new[] { WindowsProfileLibrary(true), WindowsProfileLibrary(false) })
                if(File.Exists(Path.Combine(library,saved.Profile+".json")))return library;
        }
        return ProfileLibrary();
    }
    internal static string ProfileLibrary()
    {
        if(OperatingSystem.IsMacOS())return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Library/Application Support/Claude-3p/configLibrary");
        return WindowsProfileLibrary(PrefersPackagedProfile());
    }

    private static string WindowsProfileLibrary(bool packaged)
    {
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(packaged?Path.Combine(local,"Packages","Claude_pzs8sxrjxfjjc","LocalCache","Local"):local,
            "Claude-3p","configLibrary");
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,ExactSpelling=true)]
    private static extern int GetPackagesByPackageFamily(string packageFamilyName,ref uint count,IntPtr names,
        ref uint bufferLength,IntPtr buffer);

    internal bool UsesPackagedProfile()=>string.Equals(Library(Load()),WindowsProfileLibrary(true),StringComparison.OrdinalIgnoreCase);

    private static bool PrefersPackagedProfile()
    {
        uint count=0,length=0;
        int result=GetPackagesByPackageFamily("Claude_pzs8sxrjxfjjc",ref count,IntPtr.Zero,ref length,IntPtr.Zero);
        return result==122 && count>0;
    }
    // Certificate pinning authenticates the gateway directly; proxy CONNECT tunnels only add a failure point.
    internal static HttpClientHandler RemoteHandler(Ticket t)
    {
        var pin=Convert.FromHexString(t.Pin);
        return new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false,
            ServerCertificateCustomValidationCallback=(_,cert,_,_)=>MatchesPin(pin,cert)};
    }
    private static SocketsHttpHandler WorkbenchTransportHandler(Ticket t)
    {
        var pin=Convert.FromHexString(t.Pin);
        return new SocketsHttpHandler
        {
            AutomaticDecompression=DecompressionMethods.GZip,
            AllowAutoRedirect=false,
            UseCookies=false,
            UseProxy=false,
            ConnectTimeout=TimeSpan.FromSeconds(10),
            PooledConnectionIdleTimeout=TimeSpan.FromSeconds(10),
            PooledConnectionLifetime=TimeSpan.FromMinutes(2),
            SslOptions=new SslClientAuthenticationOptions
            {
                RemoteCertificateValidationCallback=(_,cert,_,_)=>MatchesPin(pin,cert as System.Security.Cryptography.X509Certificates.X509Certificate2)
            }
        };
    }
    private readonly Dictionary<string,SocketsHttpHandler> syncTransports=new();
    private readonly List<SocketsHttpHandler> retiredTransports=new();
    private void RetireTransportLocked(SocketsHttpHandler handler)
    {
        retiredTransports.Add(handler);
        _=Task.Run(async()=>{
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(60)).ConfigureAwait(false);
                bool owned;
                lock(syncTransports){owned=retiredTransports.Remove(handler);}
                if(owned)handler.Dispose();
            }
            catch{}
        });
    }
    internal void ResetTransports()
    {
        lock(syncTransports)
        {
            foreach(var handler in syncTransports.Values)RetireTransportLocked(handler);
            syncTransports.Clear();
        }
    }
    private void InvalidateTransport(string key,SocketsHttpHandler? expected=null)
    {
        lock(syncTransports)
        {
            if(syncTransports.TryGetValue(key,out var prior)&&(expected==null||ReferenceEquals(prior,expected)))
            {
                syncTransports.Remove(key);
                RetireTransportLocked(prior);
            }
        }
    }
    private void ClearTransports()
    {
        List<SocketsHttpHandler> toDispose;
        lock(syncTransports)
        {
            toDispose=[..syncTransports.Values,..retiredTransports];
            syncTransports.Clear();
            retiredTransports.Clear();
        }
        foreach(var handler in toDispose)try{handler.Dispose();}catch{}
    }
    private (HttpClient Client,string Key,SocketsHttpHandler? Pooled) RemoteWorkbench(Ticket t,bool reuse)
    {
        var endpoint=personalEndpoint?.Invoke()??new Uri(t.Url);
        string key=endpoint.AbsoluteUri+"|"+t.Pin+"|"+t.Key;
        SocketsHttpHandler handler;bool owns=true;SocketsHttpHandler? pooled=null;
        if(reuse)
        {
            lock(syncTransports)
            {
                if(syncTransports.TryGetValue(key,out var prior)){handler=prior;owns=false;pooled=prior;}
                else
                {
                    if(syncTransports.Count>=8)
                    {
                        var oldest=syncTransports.Keys.First();
                        RetireTransportLocked(syncTransports[oldest]);
                        syncTransports.Remove(oldest);
                    }
                    handler=WorkbenchTransportHandler(t);
                    syncTransports[key]=handler;
                    owns=false;
                    pooled=handler;
                }
            }
        }
        else handler=WorkbenchTransportHandler(t);
        var c=new HttpClient(handler,disposeHandler:owns){BaseAddress=endpoint,Timeout=TimeSpan.FromMinutes(11),MaxResponseContentBufferSize=1024*1024};
        c.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",t.Key);
        c.DefaultRequestHeaders.Add("X-SafeCode-Platform",OperatingSystem.IsMacOS()?"macos":"windows");
        c.DefaultRequestHeaders.Add("X-SafeCode-Client","safecode-desktop");
        return (c,key,pooled);
    }
    private HttpClient Remote(Ticket t)
    {
        var endpoint=personalEndpoint?.Invoke()??new Uri(t.Url);
        var c=new HttpClient(RemoteHandler(t),disposeHandler:true){BaseAddress=endpoint,Timeout=TimeSpan.FromMinutes(11),MaxResponseContentBufferSize=1024*1024};
        c.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",t.Key);
        c.DefaultRequestHeaders.Add("X-SafeCode-Platform",OperatingSystem.IsMacOS()?"macos":"windows");
        c.DefaultRequestHeaders.Add("X-SafeCode-Client","safecode-desktop");
        return c;
    }

    internal static bool MatchesPin(ReadOnlySpan<byte> pin,System.Security.Cryptography.X509Certificates.X509Certificate2? certificate)
        =>certificate!=null&&DateTime.UtcNow>=certificate.NotBefore.ToUniversalTime()&&
            DateTime.UtcNow<=certificate.NotAfter.ToUniversalTime()&&
            CryptographicOperations.FixedTimeEquals(pin,certificate.GetCertHash(HashAlgorithmName.SHA256));

    internal static void WriteProfileFile(string path,byte[] data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            var options=new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write,Share=FileShare.None};
            if(!OperatingSystem.IsWindows())options.UnixCreateMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
            using(var stream=new FileStream(temp,options)){stream.Write(data);stream.Flush(true);}
            File.Move(temp,path,true);
        }
        finally{DeleteOptionalFile(temp);}
    }
    private static byte[]? ReadOptionalFile(string path)
    {
        try{return File.ReadAllBytes(path);}
        catch(FileNotFoundException){return null;}
        catch(DirectoryNotFoundException){return null;}
    }
    private static void DeleteOptionalFile(string path)
    {
        try{File.Delete(path);}
        catch(DirectoryNotFoundException){}
    }
    private static void RestoreFile(string path,byte[]? original)
    {
        if(original==null)DeleteOptionalFile(path);else WriteProfileFile(path,original);
    }
    internal static JsonObject ReadProfileMeta(string lib)
        =>ParseProfileMeta(ReadOptionalFile(Path.Combine(lib,"_meta.json")));
    private static JsonObject ParseProfileMeta(byte[]? data)
    {
        var meta=data!=null?JsonNode.Parse(data) as JsonObject:new JsonObject{["entries"]=new JsonArray(),["appliedId"]=""};
        if(meta?["entries"] is not JsonArray)throw new IOException("Claude 配置列表无法读取。");
        return meta;
    }
    private sealed record LegacyMacProfile(string Id,string Token,int Port);

    internal void RemoveLegacyMacProfiles(JsonObject meta,string library)
    {
        if(meta["hybridPointer"]!=null)return;
        var entries=meta["entries"]!.AsArray();
        foreach(var entry in entries.OfType<JsonObject>().Where(entry=>ProfileText(entry,"name") is "PokeCode SSH" or "SafeCode SSH").ToArray())
        {
            var id=ProfileText(entry,"id");
            if(!Guid.TryParseExact(id,"D",out _))continue;
            var path=Path.Combine(library,id+".json");
            var data=ReadOptionalFile(path);
            if(data==null||!OwnsLegacyMacProfile(id!,data))continue;
            entries.Remove(entry);
            if(ProfileText(meta,"appliedId")==id)meta["appliedId"]="";
        }
    }

    private bool OwnsLegacyMacProfile(string id,byte[] data)
    {
        try{return JsonNode.Parse(data) is JsonObject profile&&MatchesLegacyMacProfile(id,profile);}
        catch(Exception error)when(error is JsonException or CryptographicException){return false;}
    }

    private bool MatchesLegacyMacProfile(string id,JsonObject profile)
    {
        var url=ProfileText(profile,"inferenceGatewayBaseUrl");
        if(!Uri.TryCreate(url,UriKind.Absolute,out var endpoint)||endpoint.Port is <1024 or >65535
            ||url!="http://127.0.0.1:"+endpoint.Port)return false;
        var credential=ProfileText(profile,"inferenceGatewayApiKey");
        var encrypted=ReadOptionalFile(Path.Combine(dataDirectory,"desktop-ssh.aes"));
        if(encrypted==null)return false;
        byte[] plain=unprotect(encrypted);
        try
        {
            var state=JsonSerializer.Deserialize<LegacyMacProfile>(plain);
            if(state==null || state.Id!=id || state.Port!=endpoint.Port || string.IsNullOrEmpty(state.Token))return false;
            if(state.Token==credential)return true;
            return credential is {Length:>14}&&credential.StartsWith("__sealed__:v1:",StringComparison.Ordinal)
                &&ProfileText(profile,"inferenceProvider")=="gateway"&&ProfileText(profile,"inferenceGatewayAuthScheme")=="bearer"
                &&ProfileText(profile,"inferenceCredentialKind")=="static"&&ProfileText(profile,"deploymentDisplayName") is ("PokeCode" or "SafeCode");
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }

    private static string? ProfileText(JsonObject obj,string name)=>
        obj[name] is JsonValue value&&value.TryGetValue<string>(out var text)?text:null;

    private Saved Load()=>JsonSerializer.Deserialize<Saved>(unprotect(File.ReadAllBytes(StatePath)),Json)??throw new IOException("无法读取保存的接入配置。");
    private void Save(Saved value)
    {
        byte[] data=JsonSerializer.SerializeToUtf8Bytes(value,Json);
        try{WriteProfileFile(StatePath,protect(data));}
        finally{CryptographicOperations.ZeroMemory(data);}
    }

    private sealed record KeyEntry(string Id,string Name,Ticket Remote,bool Authorized);
    internal object CurrentStatus()=>Status();
    private object Status(string? error=null)
    {
        var connection=ConnectionStatus;
        var saved=Configured?Load():null;
        bool unbindPending=saved?.UnbindPending==true;
        return new{configured=saved!=null,running=Running&&!unbindPending,
            deviceAlias=saved?.Device?.Alias,connection.StartedAt,connection.ClientConnected,connection.RequestError,connection.DeviceProblem,unbindPending,
            error=error??(unbindPending?"本机接入已停用，网关尚未确认解绑。":null)};
    }
    // The classifier accepts permission checks only. Publishing it as a chat model
    // also makes it compete with the real Sonnet family default in Desktop.
    internal static void SetClassifier(JsonObject profile,string classifier)
    {
        if(profile["claudeCodeSettings"] is null)profile["claudeCodeSettings"]=new JsonObject();
        var settings=profile["claudeCodeSettings"]!.AsObject();
        if(settings["env"] is null)settings["env"]=new JsonObject();
        settings["env"]!.AsObject()["CLAUDE_CODE_AUTO_MODE_MODEL"]=classifier;
    }

    internal Task<long> PrepareLaunchAsync(CancellationToken ct)
        => throw new InvalidOperationException("当前版本仅启用个人 SSH 工作台模式。");

    internal static void ValidateProfileModels(JsonObject profile,JsonArray available)
    {
        var names=available.Select(row=>ProfileText(row!.AsObject(),"name")).ToHashSet(StringComparer.Ordinal);
        if(profile["inferenceModels"] is not JsonArray {Count:>0} configured ||
            configured.Any(row=>row is not JsonObject entry || !names.Contains(ProfileText(entry,"name"))))
            throw new InvalidOperationException("Claude 配置里的模型已变更，请在 PokeCode 接入设置中刷新模型列表，再打开 Claude。");
    }

    internal static async Task<JsonArray> CheckLaunchRouteAsync(int port,string bearer,CancellationToken ct)
    {
        using var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false})
            {Timeout=TimeSpan.FromSeconds(10),MaxResponseContentBufferSize=1024*1024};
        using var request=new HttpRequestMessage(HttpMethod.Get,$"http://127.0.0.1:{port}/v1/models");
        request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
        request.Headers.Add("X-SafeCode-Launch-Probe","1");
        try
        {
            using var response=await client.SendAsync(request,ct);
            if(response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                throw new InvalidOperationException("模型查询被拒绝，请检查 Key 权限并重新启用 PokeCode 接入。");
            if(!response.IsSuccessStatusCode)
                throw new InvalidOperationException($"本机转发器查询网关模型时收到 HTTP {(int)response.StatusCode}。请检查 PokeCode 接入后重试。");
            var body=JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
            if(body is not JsonObject root || root["data"] is not JsonArray rows)
                throw new JsonException();
            try{return ReadModelCatalog(rows).Models;}
            catch(IOException e){throw new InvalidOperationException("网关没有返回可用的聊天模型，请检查 Key 的模型权限。",e);}
            catch(Exception e) when(e is InvalidOperationException or FormatException or InvalidCastException){throw new JsonException("Invalid model",e);}
        }
        catch(JsonException){throw new InvalidOperationException("网关返回的模型目录格式无效，请检查网关地址及登录页重定向。");}
        catch(HttpRequestException)
        {throw new InvalidOperationException("无法通过 PokeCode 本机转发器查询网关模型，请检查接入后重试。");}
        catch(OperationCanceledException) when(!ct.IsCancellationRequested)
        {throw new InvalidOperationException("通过 PokeCode 查询网关模型超时，请检查连接后重试。");}
    }

    internal static JsonObject PrepareProfile(string library,string id,int port,string local)
    {
        if(ProfileText(ReadProfileMeta(library),"appliedId")!=id)
            throw new InvalidOperationException("Claude Desktop 当前选中了其他配置。请重新启用 PokeCode 接入后再打开。");
        var path=Path.Combine(library,id+".json");
        var profile=JsonNode.Parse(File.ReadAllBytes(path)) as JsonObject;
        var credential=profile==null?null:ProfileText(profile,"inferenceGatewayApiKey");
        // Desktop may seal its local bearer after reading the profile.
        if(profile==null||ProfileText(profile,"inferenceProvider")!="gateway"||
            ProfileText(profile,"inferenceGatewayAuthScheme")!="bearer"||
            ProfileText(profile,"inferenceGatewayBaseUrl")!="http://127.0.0.1:"+port||
            (credential!=local && !(credential?.StartsWith("__sealed__:v1:",StringComparison.Ordinal)==true && credential.Length>14)))
            throw new InvalidOperationException("Claude Desktop 接入配置已变更，请重新启用 PokeCode 接入。");
        if(ProfileText(profile,"codeDefaultPermissionMode")!="auto")
        {
            profile["codeDefaultPermissionMode"]="auto";
            WriteProfileFile(path,JsonSerializer.SerializeToUtf8Bytes(profile));
        }
        return profile;
    }

    private static void MigrateClassifier(string path)
    {
        if(!File.Exists(path))return;
        var profile=JsonNode.Parse(File.ReadAllBytes(path))?.AsObject();
        if(profile?["autoModeClassifierModel"] is not JsonValue legacy ||
            !legacy.TryGetValue<string>(out var classifier) || profile["inferenceModels"] is not JsonArray models)return;
        var matches=models.Where(m=>(string?)m?["name"]==classifier).ToArray();
        if(models.Count==matches.Length)throw new InvalidDataException("此配置缺少可用的聊天模型，请重新启用接入。");
        foreach(var match in matches)models.Remove(match);
        SetClassifier(profile,classifier);
        profile.Remove("autoModeClassifierModel");
        WriteProfileFile(path,JsonSerializer.SerializeToUtf8Bytes(profile));
    }

    private static async Task<(JsonArray Models,string? Classifier)> FetchModelCatalogAsync(HttpClient client,CancellationToken ct)
    {
        using var request=new HttpRequestMessage(HttpMethod.Get,"/v1/cloudcli/models");
        request.Headers.ConnectionClose=true;
        using var response=await client.SendAsync(request,ct);
        if(response.StatusCode==HttpStatusCode.Unauthorized)throw new InvalidOperationException("Key 无效、已过期或已撤销。");
        response.EnsureSuccessStatusCode();
        var catalog=JsonNode.Parse(await response.Content.ReadAsStringAsync(ct))?["data"]?.AsArray()
            ??throw new IOException("模型列表无效。");
        return ReadModelCatalog(catalog);
    }

    private static readonly Regex ModelId=new(@"\A[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}(?:\[1m\])?\z");
    private static readonly string[] EffortDescending=["max","xhigh","high","medium","low"];
    internal static (JsonArray Models,string? Classifier) ReadModelCatalog(JsonArray catalog)
    {
        var models=new JsonArray();string? classifier=null;
        foreach(var m in catalog)
        {
            string? id=(string?)m?["id"];if(id==null||!ModelId.IsMatch(id))continue;
            if((bool?)m?["auto_mode_classifier"]==true){classifier=id;continue;}
            string label=(string?)m?["display_name"]??id;
            string? alias=(string?)m?["desktop_model_id"];
            var entry=new JsonObject{["name"]=alias!=null&&ModelId.IsMatch(alias)?alias:id,["labelOverride"]=label};
            foreach(var (src,dst) in new[]{("supports_1m","supports1m"),("prefer_1m","prefer1m"),("anthropic_family_tier","anthropicFamilyTier"),("is_family_default","isFamilyDefault"),("behaves_as","behavesAs")})
                if(m?[src] is {} value)entry[dst]=value.DeepClone();
            if(m?["supported_effort_levels"] is JsonArray levels &&
                Array.Find(EffortDescending,effort=>levels.Any(level=>level is JsonValue value&&
                    value.TryGetValue<string>(out var supported)&&supported==effort)) is {} maximum)
                entry["maxEffort"]=maximum;
            models.Add(entry);
            if((string?)m?["desktop_ultracode_model_id"] is {} ultracode&&ModelId.IsMatch(ultracode))
            {
                var workflow=new JsonObject{["name"]=ultracode,["labelOverride"]=label+" · Ultracode",["maxEffort"]="xhigh"};
                if(m?["ultracode_supports_1m"] is {} extended)workflow["supports1m"]=extended.DeepClone();
                if(entry["prefer1m"] is {} preferred)workflow["prefer1m"]=preferred.DeepClone();
                if(entry["behavesAs"] is {} resolved)workflow["behavesAs"]=resolved.DeepClone();
                models.Add(workflow);
            }
        }
        if(models.Count==0)throw new IOException("远端 CLI 未提供可用模型。");
        return (models,classifier);
    }

    private static bool IsProfileAccessError(Exception error)=>error is UnauthorizedAccessException or SecurityException or DirectoryNotFoundException or FileNotFoundException;
    private static Exception ProfileError(Exception error)=>error switch
    {
        UnauthorizedAccessException or SecurityException=>new IOException("无法访问本机 Claude Desktop 或 PokeCode 的配置文件。请使用平时运行 Claude Desktop 的系统账户，并检查该账户的文件权限。",error),
        DirectoryNotFoundException or FileNotFoundException=>new IOException("Claude Desktop 的本机配置位置已变更。请重新打开 Claude Desktop 后再试。",error),
        _=>error
    };

    internal async Task StopAsync()
    {
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            personalActive=false;personalStartedAt=null;personalDevicePath=null;

            ClearTransports();
        }
        finally{gate.Release();}
    }
    public void Dispose(){StopAsync().GetAwaiter().GetResult();ClearTransports();}
}
