using Renci.SshNet;

namespace PokeCode.Core;

public sealed record LoopbackRule(int Local,int Remote);

public sealed partial class SshSession
{
    private readonly object mappingGate=new();
    private readonly Dictionary<LoopbackRule,ForwardedPortRemote> mappings=new();
    private SshClient? mappingOwner;
    private LoopbackRule[] desiredPorts=[];
    private IReadOnlyDictionary<int,string> mappingErrors=new Dictionary<int,string>();

    public static void ValidatePorts(LoopbackRule[] rules)
    {
        if(rules.Length>32 || rules.Any(r=>r is null || r.Local is <1 or >65535 || r.Remote is <1 or >65535))
            throw new InvalidOperationException("最多映射 32 个 TCP 端口，范围为 1–65535。");
        if(rules.DistinctBy(r=>r.Remote).Count()!=rules.Length || rules.DistinctBy(r=>r.Local).Count()!=rules.Length)
            throw new InvalidOperationException("本机端口或 VPS 端口重复。");
    }

    public Task<IReadOnlyDictionary<int,string>> SetPortsAsync(LoopbackRule[] rules)
    {
        ValidatePorts(rules);
        Volatile.Write(ref desiredPorts,rules.ToArray());
        return Task.Run(ApplyPorts);
    }

    private void ResumePorts()
    {
        if(Volatile.Read(ref desiredPorts).Length!=0) _=Task.Run(ApplyPorts);
    }

    public IReadOnlyDictionary<int,string> PortStatus=>Volatile.Read(ref mappingErrors);

    private IReadOnlyDictionary<int,string> ApplyPorts()
    {
        lock(mappingGate)
        {
            var next=new Dictionary<int,string>();
            var transport=client;
            var requested=Volatile.Read(ref desiredPorts);
            if(mappingOwner!=transport)
            {
                // The previous SSH client owns and disposes its forwards.
                mappings.Clear();
                mappingOwner=transport;
            }
            if(disposed!=0 || transport?.IsConnected!=true)return next;
            foreach(var pair in mappings.ToArray())
            {
                if(requested.Contains(pair.Key)&&pair.Value.IsStarted)continue;
                ReleasePort(transport,pair.Value);
                mappings.Remove(pair.Key);
            }
            string? blocked=null;
            if(requested.Any(r=>!mappings.ContainsKey(r)))
            {
                // OpenSSH GatewayPorts=yes would override even an explicit loopback bind.
                try
                {
                    using var check=transport.CreateCommand("""
                        set -- $SSH_CONNECTION
                        /usr/sbin/sshd -T -C "user=$(id -un),addr=$1,host=$1,laddr=$3,lport=$4" 2>/dev/null | grep -Ex 'gatewayports (no|clientspecified)'
                        """);
                    check.CommandTimeout=TimeSpan.FromSeconds(8);
                    if(string.IsNullOrWhiteSpace(check.Execute())||check.ExitStatus!=0)
                        blocked="无法确认 SSH 仅绑定回环地址，请检查 GatewayPorts";
                }
                catch{blocked="SSH 端口策略检查失败，请重试";}
            }
            foreach(var rule in requested)
            {
                if(mappings.ContainsKey(rule)){next[rule.Local]="";continue;}
                if(blocked!=null){next[rule.Local]=blocked;continue;}
                if(disposed!=0 || transport!=client || !transport.IsConnected)break;
                var forward=new ForwardedPortRemote("127.0.0.1",(uint)rule.Remote,"127.0.0.1",(uint)rule.Local);
                try
                {
                    transport.AddForwardedPort(forward);
                    forward.Start();
                    mappings.Add(rule,forward);
                    next[rule.Local]="";
                }
                catch
                {
                    ReleasePort(transport,forward);
                    next[rule.Local]="绑定失败，请检查 VPS 端口占用或 SSH 转发权限";
                }
            }
            Volatile.Write(ref mappingErrors,next);
            return next;
        }
    }

    private static void ReleasePort(SshClient owner,ForwardedPortRemote port)
    {
        try{owner.RemoveForwardedPort(port);}catch{}
        DisposeMountResource(port);
    }
}
