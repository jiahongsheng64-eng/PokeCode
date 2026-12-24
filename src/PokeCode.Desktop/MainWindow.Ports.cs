using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private sealed record SavedPorts(string Server,string Fingerprint,LoopbackRule[] Rules);
    private string PortsPath(string id)=>Path.Combine(ServerProfiles.DataDirectory(dataDirectory,id),"loopback-ports.bin");

    private LoopbackRule[] ReadPorts(string id,SshSession ssh)
    {
        var path=PortsPath(id);
        if(!File.Exists(path))return [];
        var saved=JsonSerializer.Deserialize<SavedPorts>(LocalSecrets.Unprotect(File.ReadAllBytes(path)));
        if(saved==null||saved.Server!=id||saved.Fingerprint!=ssh.Fingerprint||saved.Rules==null)
            throw new InvalidDataException("端口配置与服务器身份不匹配。");
        SshSession.ValidatePorts(saved.Rules);
        return saved.Rules;
    }

    private void RestorePorts(string id,SshSession ssh)
    {
        try
        {
            var saved=ReadPorts(id,ssh);
            if(saved.Length>0)_=ssh.SetPortsAsync(saved);
        }
        catch{QueueLog("connection","未能验证已保存的端口映射，已跳过。");}
    }

    private async Task<object> PortSettingsAsync(string operation,JsonElement args)
    {
        var current=displayedServer;
        if(current?.Session is not {IsConnected:true} ssh||serverSwitching||current.Removed)
            throw new InvalidOperationException("请先连接工作服务器。");
        var id=current.Id;
        string name=ServerProfiles.Get(id).Name;
        var rules=ReadPorts(id,ssh);
        if(operation=="ports.save")
        {
            if(args.GetProperty("id").GetString()!=id||current.Busy)
                throw new InvalidOperationException("服务器状态已变化，请刷新后再试。");
            rules=args.GetProperty("rules").EnumerateArray().Select(item=>new LoopbackRule(
                item.GetProperty("local").GetInt32(),item.GetProperty("remote").GetInt32())).ToArray();
            SshSession.ValidatePorts(rules);
            var path=PortsPath(id);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temp=path+"."+Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllBytes(temp,LocalSecrets.Protect(JsonSerializer.SerializeToUtf8Bytes(new SavedPorts(id,ssh.Fingerprint,rules))));
                File.Move(temp,path,true);
            }
            finally{File.Delete(temp);}
            await ssh.SetPortsAsync(rules);
        }
        var listening=await Task.Run(()=>IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()
            .Where(e=>e.Address.Equals(IPAddress.Loopback)||e.Address.Equals(IPAddress.Any))
            .Select(e=>e.Port).Distinct().Order().ToArray());
        var owners=await Task.Run(PortDiscovery.Read);
        if(displayedServer!=current||ssh!=current.Session||!ssh.IsConnected)
            throw new InvalidOperationException("连接已变化，请刷新。");
        var status=ssh.PortStatus;
        return new{id,name,listening,owners,rules=rules.Select(r=>new{local=r.Local,remote=r.Remote,error=status.GetValueOrDefault(r.Local,"等待连接")}).ToArray()};
    }
}
