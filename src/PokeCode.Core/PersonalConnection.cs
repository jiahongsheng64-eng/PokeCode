using System.Text.Json;
using Renci.SshNet;

namespace PokeCode.Core;

public sealed partial class SshSession
{
    public async Task<ServerInfo> RefreshPersonalServerAsync(CancellationToken ct)
        =>Server=await RequestAsync<ServerInfo>("inspect",null,ct);

    public async Task<JsonElement> ReadPersonalSetupAsync(CancellationToken ct,string executor="claude")
    {
        if(executor is not ("claude" or "antigravity"))throw new ArgumentException("未知执行器。");
        const string probe="""
            import json,os,pwd,subprocess,sys
            from pathlib import Path
            account=Path('/var/lib/safe-code/account.json')
            try: user=json.loads(account.read_text()).get('username','')
            except (OSError,ValueError): user=''
            try: entry=pwd.getpwnam(user) if user and user!='root' else None
            except KeyError: entry=None
            home=Path(entry.pw_dir) if entry else None
            provider=sys.argv[1]
            cli=home/('.local/bin/agy' if provider=='antigravity' else '.local/bin/claude') if home else None
            installed=bool(cli and cli.is_file())
            logged=None
            if installed:
                try:
                    env=dict(os.environ);env.pop('CLAUDE_CONFIG_DIR',None);env.pop('ANTHROPIC_API_KEY',None);env.pop('CLAUDE_CODE_OAUTH_TOKEN',None)
                    args=['runuser','-u',user,'--','env','HOME='+str(home),str(cli)]+(['models'] if provider=='antigravity' else ['auth','status','--json'])
                    value=subprocess.run(args,capture_output=True,text=True,timeout=12,env=env)
                    if provider=='antigravity':logged=value.returncode==0
                    else:
                        status=json.loads(value.stdout);logged=status.get('loggedIn') if isinstance(status.get('loggedIn'),bool) else None
                except (OSError,ValueError,subprocess.TimeoutExpired): pass
            def active(unit):
                try:return subprocess.run(['systemctl','is-active','--quiet',unit],timeout=3).returncode==0
                except (OSError,subprocess.TimeoutExpired):return False
            gateway=bool(home and (home/'.config/safe-code/cloudcli-gateway.json').is_file() and Path('/opt/safe-code/desktop-api/server.py').is_file() and active('safe-code-desktop-api'))
            if provider=='antigravity':gateway=gateway and Path('/opt/safe-code/desktop-api/antigravity_runtime.py').is_file() and Path('/etc/systemd/system/safe-code-desktop-api.service.d/40-antigravity.conf').is_file()
            print(json.dumps({'cliInstalled':installed,'gatewayReady':gateway,'loggedIn':logged,'workUser':user,'loginCommand':'~/.local/bin/agy acp --login' if provider=='antigravity' else 'claude auth login'}))
            """;
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);deadline.CancelAfter(TimeSpan.FromSeconds(30));
        using var result=JsonDocument.Parse(await ExecuteTextAsync(prefix+"python3 -B -c "+Quote(probe)+" "+Quote(executor),deadline.Token));
        return result.RootElement.Clone();
    }
    public async Task<JsonElement> InitializePersonalEnvironmentAsync(CancellationToken ct,string executor="claude")
    {
        if(Server?.ConnectionOnly==true)Server=await RequestAsync<ServerInfo>("inspect",null,ct);
        if(Server?.Statuses.GetValueOrDefault("account")!=true)
            Server=await DeployAsync("account",null,ct:ct,password:Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)),hostname:Server?.Hostname??"");
        if(executor=="claude"&&Server?.Statuses.GetValueOrDefault("claude")!=true)Server=await DeployAsync("claude",null,ct:ct);
        if(executor=="antigravity"&&Server?.CloudReady!=true)Server=await DeployAsync("cloud",null,ct:ct);
        var result=await InstallPublicGatewayAsync(ct,personal:true);
        if(executor=="antigravity")Server=await DeployAsync("antigravity",null,ct:ct);
        Server=await RequestAsync<ServerInfo>("inspect",null,ct);
        return result;
    }
    private ForwardedPortLocal? personalApiForward;
    private SshClient? personalApiOwner;
    private readonly object personalApiGate=new();
    private int personalApiPort;
    public bool PersonalApiReady=>IsConnected&&ReferenceEquals(personalApiOwner,client)&&personalApiForward?.IsStarted==true;
    public string HostControlClientId=>HasHostControl?hostClientId:throw new InvalidOperationException("请先授权本机访问。");
    public Uri PersonalApiEndpoint()
    {
        lock(personalApiGate)
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref disposed)!=0,this);
            if(!IsConnected)throw new InvalidOperationException("SSH 连接已断开，请重新连接服务器。");
            if(personalApiPort==0)throw new InvalidOperationException("模型转发通道尚未配置，请重新连接服务器。");
            EnsurePersonalApiForward(personalApiPort);
            return new Uri("https://127.0.0.1:"+personalApiForward!.BoundPort);
        }
    }
    public async Task<JsonElement> ConfigurePersonalConnectionAsync(string platform,string hostname,CancellationToken ct)
    {
        RequireVerifiedHostControl();
        var descriptor=await RequestGatewayAsync(new{action="personal_connect",clientId=hostClientId,platform,hostname,originHost=Host},ct);
        if(descriptor.TryGetProperty("setupRequired",out var setup)&&setup.GetBoolean())return descriptor;
        int port=descriptor.GetProperty("port").GetInt32();
        lock(personalApiGate)EnsurePersonalApiForward(port);
        return descriptor;
    }
    public void ResetPersonalApiForward()
    {
        lock(personalApiGate)
        {
            if(Volatile.Read(ref disposed)!=0)return;
            if(personalApiForward is {} previous)
            {
                RemoveTunnel(previous);try{personalApiOwner?.RemoveForwardedPort(previous);}catch{}
                DisposeMountResource(previous);personalApiForward=null;personalApiOwner=null;
            }
            if(Volatile.Read(ref disposed)==0&&IsConnected&&personalApiPort is >=1 and <=65535)
            {
                try{EnsurePersonalApiForward(personalApiPort);}catch{}
            }
        }
    }
    private void RestorePersonalApiForwardIfConfigured()
    {
        lock(personalApiGate)
        {
            if(IsConnected&&personalApiPort is >=1 and <=65535)
            {
                try{EnsurePersonalApiForward(personalApiPort);}catch{}
            }
        }
    }
    private void EnsurePersonalApiForward(int port)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref disposed)!=0,this);
        if(!IsConnected)throw new InvalidOperationException("SSH 连接已断开，请重新连接服务器。");
        if(port is <1 or >65535)throw new InvalidOperationException("模型转发端口无效。");
        if(!PersonalApiReady||personalApiPort!=port)
        {
            if(personalApiForward is {} previous)
            {
                RemoveTunnel(previous);try{personalApiOwner?.RemoveForwardedPort(previous);}catch{}
                DisposeMountResource(previous);personalApiForward=null;personalApiOwner=null;
            }
            var forward=new ForwardedPortLocal("127.0.0.1",0,"127.0.0.1",(uint)port);
            forward.Exception+=(_,e)=>ObserveConnectionFault("personal_api_forward",e.Exception);
            client!.AddForwardedPort(forward);
            try{forward.Start();AddTunnel(forward);personalApiForward=forward;personalApiOwner=client;personalApiPort=port;}catch{try{client.RemoveForwardedPort(forward);}catch{}forward.Dispose();throw;}
        }
    }
}
