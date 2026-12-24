using PokeCode.Core;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PokeCode.Desktop;
internal sealed class WindowsHostControl : IDisposable
{
    private static readonly object sharedGate=new();
    private static WindowsHostControl? shared;
    private int sharedOwners;
    internal static WindowsHostControl Acquire(string directory)
    {
        lock(sharedGate){shared??=new WindowsHostControl(directory);shared.sharedOwners++;return shared;}
    }
    private readonly string machineId;
    private SshSession? session;
    private volatile CancellationTokenSource? heartbeat;
    private Task? heartbeatTask;
    private string nonce="";
    private readonly SemaphoreSlim gate=new(1,1);
    private readonly object bindingsGate=new();
    private readonly object leaseGate=new();
    private readonly Dictionary<SshSession,string> bindings=new();
    private LocalSsh? local;
    public bool Enabled=>heartbeat!=null;
    internal bool IsEnabledFor(SshSession target){lock(bindingsGate)return Enabled&&bindings.ContainsKey(target)&&target.HasHostControl;}
    internal void Select(SshSession? target)=>session=target;
    public string DefaultAlias=>"win-"+machineId[..6];
    public HostControlStatus Status=>session?.HostControlStatus??new(false,"disabled",DefaultAlias,"","未启用");
    public WindowsHostControl(string dataDirectory)
    {
        string path=Path.Combine(dataDirectory,"host-machine-id");
        machineId=File.Exists(path)?File.ReadAllText(path).Trim():Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        if(!Regex.IsMatch(machineId,@"\A[a-f0-9]{32}\z"))throw new IOException("本机控制标识异常，请检查本机配置。");
        Directory.CreateDirectory(dataDirectory);if(!File.Exists(path))File.WriteAllText(path,machineId);
    }
    public async Task<HostControlStatus> EnableAsync(SshSession target,string alias,CancellationToken ct,bool allowInstall=true,Action<string>? progress=null,string channelScope="")
    {
        if(!Regex.IsMatch(alias,@"\A[a-z][a-z0-9_-]{0,31}\z"))throw new ArgumentException("别名只能使用小写字母、数字、短横线和下划线，并以字母开头。");
        await gate.WaitAsync(ct);
        if(IsEnabledFor(target)){gate.Release();return target.HostControlStatus;}
        string clientId=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(machineId+target.Fingerprint+channelScope)))[..20].ToLowerInvariant();
        bool shared=Enabled;
        try
        {
            if(target.HasHostControl)await target.StopHostControlAsync(ct,retainIdentity:true);
            var key=await target.PrepareHostControlAsync(clientId,ct);
            progress?.Invoke("host_key");
            LocalSsh ssh;
            if(shared&&local is {} current)
            {
                if(HostBridgeInstaller.Reusable(key.PublicKey,current.Sid)==null)
                    await HostBridgeInstaller.UpdateKeyAsync(key.PublicKey,nonce,current.Port,current.Sid,false,allowInstall,ct);
                ssh=current;
            }
            else{ssh=await StartLocalAsync(key.PublicKey,ct,allowInstall);local=ssh;}
            progress?.Invoke("host_local");
            session??=target;
            var status=await target.StartHostControlAsync(clientId,(uint)ssh.Port,ssh.Username,ssh.Sid,ssh.HostKey,alias,ct);
            lock(bindingsGate)bindings[target]=HostBridgeKeySet.Normalize(key.PublicKey);
            return status;
        }
        catch
        {
            lock(bindingsGate)if(bindings.Count==0)StopLease();
            try{await target.StopHostControlAsync(CancellationToken.None,retainIdentity:true);}catch{}
            try{await target.RequestAsync<JsonElement>("host_bridge",new{clientId,action="suspend"},CancellationToken.None);}catch{}
            throw;
        }
        finally{gate.Release();}
    }
    internal sealed record LocalSsh(int Port,string Username,string Sid,string HostKey);

    internal async Task<LocalSsh> EnableDeviceAsync(string publicKey,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            if(Enabled)throw new InvalidOperationException("本机远程控制已启用，请先停用。");
            session=null;
            try{return await StartLocalAsync(publicKey,ct);}
            catch{StopLease();throw;}
        }
        finally{gate.Release();}
    }

    private async Task<LocalSsh> ResumeLocalAsync(ReusableHostBridge saved,CancellationToken ct)
    {
        nonce=saved.Nonce;string lease=Path.Combine(HostBridgeInstaller.Root,"lease");
        string prior=File.ReadAllText(lease).Trim();
        if(prior!=nonce&&prior!="stopped:"+nonce)throw new IOException("本机 SSH 会话配置已变化，请重新连接。");
        await File.WriteAllTextAsync(lease,nonce,Encoding.ASCII,ct);
        using(var quickProbe=new TcpClient())
        {
            try
            {
                using var quickBudget=CancellationTokenSource.CreateLinkedTokenSource(ct);quickBudget.CancelAfter(150);
                await quickProbe.ConnectAsync(IPAddress.Loopback,saved.Port,quickBudget.Token);
                if(!File.Exists(Path.Combine(HostBridgeInstaller.Root,"stopped.txt")))
                {
                    StartHeartbeat();
                    return new(saved.Port,saved.Username,saved.Sid,saved.HostKey);
                }
            }
            catch(Exception e)when(e is SocketException or OperationCanceledException&&!ct.IsCancellationRequested){}
        }
        var timer=Stopwatch.StartNew();long lastStart=-2000;
        while(timer.Elapsed<TimeSpan.FromSeconds(8))
        {
            ct.ThrowIfCancellationRequested();
            if(timer.ElapsedMilliseconds-lastStart>=1500)
            {
                var start=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"schtasks.exe")){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
                foreach(var arg in new[]{"/Run","/TN","SafeCode-HostBridge"})start.ArgumentList.Add(arg);
                using var task=Process.Start(start)??throw new IOException("无法启动已配置的本机 SSH 通道。");
                var output=task.StandardOutput.ReadToEndAsync(ct);var error=task.StandardError.ReadToEndAsync(ct);
                await task.WaitForExitAsync(ct);await output;string message=await error;
                if(task.ExitCode!=0)throw new IOException("本机 SSH 通道无法直接恢复："+message.Trim());
                lastStart=timer.ElapsedMilliseconds;
            }
            using var probe=new TcpClient();
            try
            {
                await probe.ConnectAsync(IPAddress.Loopback,saved.Port,ct);
                if(!File.Exists(Path.Combine(HostBridgeInstaller.Root,"stopped.txt")))
                {
                    StartHeartbeat();
                    return new(saved.Port,saved.Username,saved.Sid,saved.HostKey);
                }
            }
            catch(SocketException){}
            await Task.Delay(100,ct);
        }
        throw new IOException("已配置的本机 SSH 通道未能启动，请重新连接以修复。");
    }
    private async Task<LocalSsh> StartLocalAsync(string publicKey,CancellationToken ct,bool allowInstall=true)
    {
        if(!Enabled&&heartbeatTask is {IsCompleted:false} stale)await stale.WaitAsync(ct);
        string requestPath="";
        try
        {
            using var identity=WindowsIdentity.GetCurrent();
            ReusableHostBridge? saved=null;
            try{saved=HostBridgeInstaller.Reusable(publicKey,identity.User!.Value);}catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException){}
            if(saved!=null)
            {
                try{return await ResumeLocalAsync(saved,ct);}
                catch(Exception e)when(allowInstall&&(e is IOException or UnauthorizedAccessException))
                {StopLease();await Task.Delay(1200,ct);}
            }
            if(!allowInstall)throw new HostBridgeSetupRequiredException("本机 SSH 组件需要首次配置或升级，请在账号面板点击连接完成一次授权。");
            string payload=Path.Combine(AppContext.BaseDirectory,"Payloads","openssh","OpenSSH-Win64.zip");
            if(!File.Exists(payload))throw new IOException("当前安装包未包含本机 SSH 组件，请使用完整本机控制测试包。");
            using(var input=File.OpenRead(payload))if(!Convert.ToHexString(await SHA256.HashDataAsync(input,ct)).Equals(HostBridgeInstaller.PayloadSha256,StringComparison.OrdinalIgnoreCase))throw new IOException("本机 SSH 组件校验失败，未请求管理员权限。");
            int port=0;
            for(int i=0;i<25;i++){try{var probe=new TcpListener(IPAddress.Loopback,RandomNumberGenerator.GetInt32(49152,65536));try{probe.Start();port=((IPEndPoint)probe.LocalEndpoint).Port;break;}finally{probe.Stop();}}catch(SocketException){}}
            if(port==0)throw new IOException("未找到空闲的本机 SSH 回环端口。");
            nonce=Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
            string requests=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode","HostBridge");Directory.CreateDirectory(requests);
            requestPath=Path.Combine(requests,"request-"+nonce+".json");await File.WriteAllTextAsync(requestPath,JsonSerializer.Serialize(new HostBridgeRequest(nonce,identity.User!.Value,port,publicKey)),ct);
            var start=new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=true,Verb="runas",WorkingDirectory=AppContext.BaseDirectory};start.ArgumentList.Add("--host-bridge-install");start.ArgumentList.Add(requestPath);
            using var installer=Process.Start(start)??throw new IOException("未启动管理员安装任务。");await installer.WaitForExitAsync(ct);
            if(installer.ExitCode!=0)
            {
                string failure=Path.Combine(HostBridgeInstaller.Root,"last-error.json");
                if(File.Exists(failure))
                {
                    using var problem=JsonDocument.Parse(await File.ReadAllTextAsync(failure,ct));
                    if(problem.RootElement.GetProperty("Nonce").GetString()==nonce)throw new IOException(problem.RootElement.GetProperty("Message").GetString());
                }
                throw new IOException("本机 SSH 配置未完成，或管理员授权已取消。");
            }
            using var result=JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(HostBridgeInstaller.Root,"result.json"),ct));var root=result.RootElement;
            if(root.GetProperty("Nonce").GetString()!=nonce||!root.GetProperty("Ready").GetBoolean()||root.GetProperty("Port").GetInt32()!=port)throw new IOException("本机 SSH 安装结果不匹配，未建立控制通道。");
            StartHeartbeat();
            var hostKey=root.GetProperty("HostKey").GetString()!;
            return new(port,root.GetProperty("Username").GetString()!,identity.User.Value,hostKey);
        }
        finally{if(requestPath.Length>0)File.Delete(requestPath);}
    }

    private void StartHeartbeat()
    {
        lock(leaseGate){var owner=new CancellationTokenSource();var token=owner.Token;heartbeat=owner;string activeNonce=nonce;heartbeatTask=Task.Run(()=>HeartbeatAsync(owner,token,activeNonce));}
    }
    private async Task HeartbeatAsync(CancellationTokenSource owner,CancellationToken ct,string activeNonce)
    {
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(2));
        try{do{string stopped=Path.Combine(HostBridgeInstaller.Root,"stopped.txt");if(File.Exists(stopped)&&File.ReadAllText(stopped).Trim()==activeNonce)throw new IOException("本机 SSH 进程已停止。");File.SetLastWriteTimeUtc(Path.Combine(HostBridgeInstaller.Root,"lease"),DateTime.UtcNow);}while(await timer.WaitForNextTickAsync(ct));}
        catch(OperationCanceledException){}catch{if(!StopLease(owner))return;SshSession[] targets;lock(bindingsGate)targets=bindings.Keys.ToArray();foreach(var target in targets)try{await target.StopHostControlAsync(retainIdentity:true);}catch{}}
    }
    private bool StopLease(CancellationTokenSource? expected=null)
    {
        lock(leaseGate)
        {
            if(expected!=null&&!ReferenceEquals(expected,heartbeat))return false;
            var current=heartbeat;heartbeat=null;local=null;
            try{current?.Cancel();}catch(ObjectDisposedException){}current?.Dispose();
            try{string path=Path.Combine(HostBridgeInstaller.Root,"lease");if(File.Exists(path)&&File.ReadAllText(path).Trim()==nonce)File.WriteAllText(path,"stopped:"+nonce,Encoding.ASCII);}catch{}
            return true;
        }
    }
    public async Task<HostControlStatus> DisableAsync(CancellationToken ct=default)
    {
        await gate.WaitAsync(ct);
        try
        {
            SshSession[] targets;lock(bindingsGate)targets=bindings.Keys.ToArray();
            foreach(var target in targets)await target.StopHostControlAsync(ct,retainIdentity:true);
            lock(bindingsGate)bindings.Clear();StopLease();await WaitForStoppedAsync(ct);
            return Status;
        }
        finally{gate.Release();}
    }
    internal async Task ReleaseWindowAsync(IEnumerable<SshSession> owned,CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            SshSession[] targets;
            lock(bindingsGate)targets=owned.Distinct().Where(t=>bindings.ContainsKey(t)||t.HasHostControl).ToArray();
            // The local bridge is shared. Only suspend this window's SSH tunnels.
            await Task.WhenAll(targets.Select(t=>Task.Run(
                ()=>t.StopHostControlAsync(ct,retainIdentity:true,exiting:true),ct)));
            lock(bindingsGate)
            {
                foreach(var target in targets)bindings.Remove(target);
                if(bindings.Count>0||!Enabled)return;
            }
            StopLease();
            await WaitForStoppedAsync(ct);
        }
        finally{gate.Release();}
    }

    internal async Task<HostControlStatus> DisableForAsync(SshSession target,CancellationToken ct=default,bool removeKey=true)
    {
        await gate.WaitAsync(ct);
        try
        {
            string? key;lock(bindingsGate)bindings.TryGetValue(target,out key);
            if(key==null&&!target.HasHostControl)return target.HostControlStatus;
            await target.StopHostControlAsync(ct,retainIdentity:true);
            bool empty,stillUsed;
            lock(bindingsGate){bindings.Remove(target);empty=bindings.Count==0;stillUsed=key!=null&&bindings.Values.Contains(key);}
            if(empty){StopLease();await WaitForStoppedAsync(ct);}
            else if(removeKey&&!stillUsed&&key!=null&&local is {} current)
            {
                // Approved keys can remain for reuse if an unelevated background cleanup cannot change the fixed file.
                try{await HostBridgeInstaller.UpdateKeyAsync(key,nonce,current.Port,current.Sid,true,false,ct);}
                catch(HostBridgeSetupRequiredException){}
            }
            return target.HostControlStatus;
        }
        finally{gate.Release();}
    }
    private async Task WaitForStoppedAsync(CancellationToken ct)
    {
        for(int i=0;i<40;i++)
        {
            string stopped=Path.Combine(HostBridgeInstaller.Root,"stopped.txt");
            if(!Directory.Exists(HostBridgeInstaller.Root)||(File.Exists(stopped)&&File.ReadAllText(stopped).Trim()==nonce))break;
            await Task.Delay(250,ct);
        }
    }
    public void Dispose()
    {
        lock(sharedGate)
        {
            if(ReferenceEquals(shared,this)&&sharedOwners>0){if(--sharedOwners>0)return;shared=null;}
            StopLease();
        }
    }
}
