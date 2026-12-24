using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using PokeCode.Core;

namespace PokeCode.Desktop;

internal sealed record ServerProfile(string Id,string Name,ConnectionSettings Connection,bool Legacy=false);
internal sealed record ServerProfileState(int Version,string? ActiveId,List<ServerProfile> Servers);

// Passwords and metadata share an atomic, per-user encrypted store.
internal sealed class ServerProfileStore(string path,Func<byte[],byte[]> protect,Func<byte[],byte[]> unprotect,string? activePath=null,IReadOnlySet<string>? allowed=null)
{
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string,object> Locks=new(StringComparer.OrdinalIgnoreCase);
    private readonly object sync=Locks.GetOrAdd(Path.GetFullPath(path),_=>new());
    private static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase};
    private static string Id(string id)=>Regex.IsMatch(id,"\\A[a-f0-9]{32}\\z")?id:throw new InvalidOperationException("服务器标识无效。");
    internal static bool Same(ConnectionSettings a,ConnectionSettings b)=>a.Host.Equals(b.Host,StringComparison.OrdinalIgnoreCase)&&a.Port==b.Port&&a.Username==b.Username;

    internal ServerProfileState Load()
    {
        lock(sync)
        {
            var state=Read();var rows=allowed==null?state.Servers:state.Servers.Where(p=>allowed.Contains(p.Id)).ToList();
            string? active=state.ActiveId;
            if(activePath!=null&&File.Exists(activePath))active=File.ReadAllText(activePath).Trim();
            if(!rows.Any(p=>p.Id==active))active=rows.FirstOrDefault()?.Id;
            return state with{ActiveId=active,Servers=rows};
        }
    }
    internal ServerProfile Get(string id){lock(sync)return Find(Load(),id);}
    internal ServerProfile? Current{get{lock(sync){var state=Load();return state.Servers.Find(p=>p.Id==state.ActiveId);}}}

    internal ServerProfile? ImportLegacy(ConnectionSettings? legacy)
    {
        lock(sync)
        {
            var state=Read();if(state.Servers.Count!=0||legacy==null)return state.Servers.Find(p=>p.Id==state.ActiveId);
            Validate(legacy);var profile=new ServerProfile(Guid.NewGuid().ToString("N"),"原服务器",legacy,true);
            Write(new(1,profile.Id,[profile]));return profile;
        }
    }

    internal ServerProfile Save(string? id,string name,string host,int port,string username,string password)
    {
        lock(sync)
        {
            var state=Read();ServerProfile? prior=string.IsNullOrEmpty(id)?null:Find(state,id);
            if(allowed!=null&&(prior==null||!allowed.Contains(prior.Id)))throw new InvalidOperationException("当前模式仅开放已配置的服务器，请从 Claude Code 模式管理其他服务器。");
            var connection=new ConnectionSettings(host.Trim(),username.Trim(),password,port);
            if(string.IsNullOrEmpty(password))
            {
                if(prior==null||!Same(prior.Connection,connection))throw new InvalidOperationException("请填写此服务器的密码；更换地址、端口或用户名时不能沿用旧密码。");
                connection=connection with {Password=prior.Connection.Password};
            }
            Validate(connection);name=name.Trim();if(name.Length==0)name=connection.Host;
            if(name.Length>64)throw new InvalidOperationException("服务器名称不能超过 64 个字符。");
            if(state.Servers.Any(p=>p.Id!=prior?.Id&&Same(p.Connection,connection)))throw new InvalidOperationException("该服务器已在列表中，请编辑已有连接。");
            if(prior!=null&&!Same(prior.Connection,connection))throw new InvalidOperationException("已有连接仅能修改名称和密码；其他地址、端口或用户请添加新的服务器。");
            var profile=new ServerProfile(prior?.Id??Guid.NewGuid().ToString("N"),name,connection,prior?.Legacy??false);
            var next=state.Servers.Where(p=>p.Id!=profile.Id).ToList();next.Add(profile);
            Write(state with {Servers=next});return profile;
        }
    }

    internal void Activate(string id){lock(sync){var state=Load();Find(state,id);if(activePath!=null)Atomic(activePath,System.Text.Encoding.UTF8.GetBytes(id));else Write(state with{ActiveId=id});}}
    internal void UpdateVerifiedEndpoint(string id,string host,int port)
    {
        lock(sync)
        {
            var state=Read();var prior=Find(state,id);var next=prior with{Connection=prior.Connection with{Host=host,Port=port}};Validate(next.Connection);
            if(state.Servers.Any(p=>p.Id!=id&&Same(p.Connection,next.Connection)))throw new InvalidOperationException("新入口已属于另一台保存的服务器。");
            Write(state with{Servers=state.Servers.Select(p=>p.Id==id?next:p).ToList()});
        }
    }
    internal void Remove(string id)
    {
        lock(sync)
        {
            var state=Read();Find(state,id);
            if(state.ActiveId==id)throw new InvalidOperationException("请先切换到其他服务器，再移除此连接。");
            Write(state with {Servers=state.Servers.Where(p=>p.Id!=id).ToList()});
        }
    }
    internal string DataDirectory(string root,string id)=>Path.Combine(root,"servers",Id(id));
    private static ServerProfile Find(ServerProfileState state,string id)=>state.Servers.Find(p=>p.Id==Id(id))??throw new InvalidOperationException("找不到已保存的服务器。");
    private static void Validate(ConnectionSettings settings)
    {
        if(Uri.CheckHostName(settings.Host)==UriHostNameType.Unknown||settings.Port is <1 or >65535)throw new InvalidOperationException("服务器地址或端口无效。");
        if(!Regex.IsMatch(settings.Username,"\\A[a-zA-Z_][a-zA-Z0-9_.-]{0,31}\\z"))throw new InvalidOperationException("用户名格式无效。");
        if(string.IsNullOrEmpty(settings.Password)||settings.Password.Length>4096)throw new InvalidOperationException("请填写有效的服务器密码。");
    }
    private ServerProfileState Decode(byte[] bytes)
    {
        var plain=unprotect(bytes);
        try
        {
            var state=JsonSerializer.Deserialize<ServerProfileState>(plain,Json)??throw new JsonException("Empty server profiles");
            if(state.Version!=1||state.Servers==null)throw new JsonException("Unsupported server profiles");
            var ids=new HashSet<string>();
            foreach(var item in state.Servers){Id(item.Id);Validate(item.Connection);if(!ids.Add(item.Id))throw new JsonException("Duplicate server identifier");}
            if(state.ActiveId!=null&&!ids.Contains(state.ActiveId))throw new JsonException("Active server is missing");
            return state;
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    private ServerProfileState Read()
    {
        Exception? fault=null;
        foreach(var source in new[]{path,path+".previous"})
        {
            try{return Decode(File.ReadAllBytes(source));}
            catch(FileNotFoundException){}catch(DirectoryNotFoundException){}
            catch(Exception error)when(error is IOException or CryptographicException or JsonException or InvalidOperationException){fault??=error;}
        }
        if(fault!=null)throw new IOException("无法读取已加密保存的服务器信息，请检查当前系统账户和备份。",fault);
        return new(1,null,[]);
    }
    private void Write(ServerProfileState state)
    {
        byte[] plain=JsonSerializer.SerializeToUtf8Bytes(state,Json);
        try
        {
            var encrypted=protect(plain);
            if(File.Exists(path))
            {
                try{var previous=File.ReadAllBytes(path);Decode(previous);Atomic(path+".previous",previous);}
                catch(Exception error)when(error is CryptographicException or JsonException or InvalidOperationException){}
            }
            Atomic(path,encrypted);
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    private static void Atomic(string target,byte[] bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);var temporary=target+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            var options=new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write,Share=FileShare.None};
            if(!OperatingSystem.IsWindows())options.UnixCreateMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
            using(var stream=new FileStream(temporary,options)){stream.Write(bytes);stream.Flush(true);}
            File.Move(temporary,target,true);
        }
        finally{File.Delete(temporary);}
    }
}
