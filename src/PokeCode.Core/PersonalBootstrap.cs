using System.Text.Json;
using System.Security.Cryptography;
using Renci.SshNet;

namespace PokeCode.Core;

public sealed partial class SshSession
{
    private static void TraceStartup(string stage,long start)
    {
        var path=Environment.GetEnvironmentVariable("SAFECODE_CONNECTION_TRACE");if(string.IsNullOrWhiteSpace(path))return;
        try{File.AppendAllText(path,JsonSerializer.Serialize(new{pid=Environment.ProcessId,stage="transport_"+stage,elapsedMs=System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds})+Environment.NewLine);}catch(IOException){}catch(UnauthorizedAccessException){}
    }
    private static string ComputeManagementDigest() =>
        Convert.ToHexString(SHA256.HashData(ManagementPayload.Value)).ToLowerInvariant();
    private static readonly Lazy<string> ManagementDigest=new(ComputeManagementDigest);

    private static async Task<(string Directory,ServerInfo Server)> PreparePersonalAsync(SshClient transport,CancellationToken ct)
    {
        // Only a digest crosses SSH on a warm connection. The cache contains no request data.
        const string script="""
            import base64,fcntl,gzip,hashlib,io,json,os,pathlib,re,runpy,stat,sys,tempfile
            P=pathlib.Path
            info={}
            for line in P('/etc/os-release').read_text().splitlines():
                if '=' in line:
                    k,v=line.split('=',1);info[k]=v.strip('"')
            if info.get('ID')!='ubuntu' or os.geteuid()!=0: raise RuntimeError('Expected Ubuntu root account')
            digest,action=sys.argv[1:]
            if not re.fullmatch('[a-f0-9]{64}',digest): raise ValueError('Invalid module digest')
            def private(path):
                path.mkdir(mode=0o700,exist_ok=True)
                s=path.lstat()
                if not stat.S_ISDIR(s.st_mode) or s.st_uid!=0 or s.st_mode&0o077 or path.resolve()!=path:
                    raise PermissionError('Unsafe management directory')
                return path
            def read(path,size):
                try: s=path.lstat()
                except FileNotFoundError: return None
                if not stat.S_ISREG(s.st_mode) or s.st_uid or s.st_nlink!=1 or s.st_mode&0o077:
                    raise PermissionError('Unsafe management file')
                if s.st_size>size:return None
                return path.read_bytes()
            def publish(path,data):
                with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
                    f.write(data)
                os.replace(f.name,path)
            cache=private(P('/var/cache/safe-code-management'))
            bundle=cache/(digest+'.gz')
            with os.fdopen(os.open(cache/'.lock',os.O_CREAT|os.O_NOFOLLOW|os.O_RDWR,0o600),'r+b') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX)
                raw=sys.stdin.buffer.read(1048577) if action=='put' else read(bundle,1048576)
                if not raw or len(raw)>1048576 or hashlib.sha256(raw).hexdigest()!=digest:
                    if action=='get':sys.exit(73)
                    raise ValueError('Invalid module bundle')
                with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:data=stream.read(8388609)
                if len(data)>8388608:raise ValueError('Module content exceeds limit')
                files=json.loads(data)
                if set(files)!={'agent.py','network.py','socks_egress.py','cli_management.py','desktop_install.py','claude_usage.py'}:raise ValueError('Invalid module list')
                folder=private(private(P('/run/safe-code-management'))/digest)
                for name,value in files.items():
                    content=base64.b64decode(value,validate=True)
                    if read(folder/name,len(content))!=content:publish(folder/name,content)
                if action=='put':publish(bundle,raw)
            sys.path.insert(0,str(folder))
            module=runpy.run_path(str(folder/'agent.py'))
            print(json.dumps(module['inspect_connection']()),flush=True)
            """;
        string digest=ManagementDigest.Value;
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(20));
        long started=System.Diagnostics.Stopwatch.GetTimestamp();
        foreach(string mode in new[]{"get","put"})
        {
            using var command=transport.CreateCommand("python3 -IB -c "+Quote(script)+" "+digest+" "+mode);
            command.CommandTimeout=TimeSpan.FromSeconds(20);
            var execution=command.ExecuteAsync(deadline.Token);
            try
            {
                if(mode=="put")
                {
                    using var input=command.CreateInputStream();
                    await input.WriteAsync(ManagementPayload.Value,deadline.Token);
                }
                await execution;
                if(command.ExitStatus==73&&mode=="get")continue;
                if(command.ExitStatus!=0)throw new InvalidOperationException("服务器启动检查失败："+command.Error.Trim());
                var server=JsonSerializer.Deserialize<ServerInfo>(command.Result,JsonDefaults.Options)
                    ??throw new InvalidDataException("服务器状态无效。");
                TraceStartup(mode=="get"?"cache_hit":"cache_uploaded",started);
                return ("/run/safe-code-management/"+digest,server);
            }
            finally
            {
                if(!execution.IsCompleted)deadline.Cancel();
                try{await execution;}catch when(deadline.IsCancellationRequested){}
            }
        }
        throw new InvalidOperationException("服务器启动检查未完成。");
    }

    private async Task<ServerInfo> BootstrapPersonalAsync(CancellationToken ct)
    {
        var prepared=await PreparePersonalAsync(client!,ct);
        remoteDirectory=prepared.Directory;prefix="";WriteKnownHost();
        return Server=prepared.Server;
    }
}
