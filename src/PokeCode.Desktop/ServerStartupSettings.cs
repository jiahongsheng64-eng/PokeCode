using System.IO;
using System.Text.Json;

namespace PokeCode.Desktop;

internal sealed record ServerStartupOptions(string Mode="default",string? DefaultId=null,string? Warning=null)
{
    internal string? ResolveDefault(ServerProfileState profiles)=>profiles.Servers.Find(p=>p.Id==DefaultId)?.Id??profiles.ActiveId??profiles.Servers.FirstOrDefault()?.Id;
    internal string[] Targets(ServerProfileState profiles)=>Mode=="manual"?[]:Mode=="default"?ResolveDefault(profiles) is {} id?[id]:[]:profiles.Servers.Select(p=>p.Id).ToArray();
}

internal sealed class ServerStartupSettings(string path)
{
    private static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase};
    internal ServerStartupOptions Read(ServerProfileState profiles)
    {
        try
        {
            if(!File.Exists(path))return new();
            if(new FileInfo(path).Length>8192)throw new InvalidDataException();
            var value=JsonSerializer.Deserialize<ServerStartupOptions>(File.ReadAllBytes(path),Json)??throw new InvalidDataException();
            ValidateMode(value.Mode);
            return value with{DefaultId=profiles.Servers.Any(p=>p.Id==value.DefaultId)?value.DefaultId:null,Warning=null};
        }
        catch(Exception error)when(error is IOException or UnauthorizedAccessException or JsonException or InvalidDataException or InvalidOperationException)
        {return new("manual",null,"启动设置暂不可用，已改为手动连接。重新保存启动设置即可恢复。");}
    }
    internal ServerStartupOptions Save(string mode,string? defaultId,ServerProfileState profiles)
    {
        ValidateMode(mode);if(string.IsNullOrEmpty(defaultId))defaultId=null;
        if(defaultId!=null&&!profiles.Servers.Any(p=>p.Id==defaultId))throw new InvalidOperationException("默认服务器已移除，请重新选择。");
        var value=new ServerStartupOptions(mode,defaultId);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);string temporary=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{File.WriteAllBytes(temporary,JsonSerializer.SerializeToUtf8Bytes(value,Json));File.Move(temporary,path,true);}
        finally{File.Delete(temporary);}
        return value;
    }
    private static void ValidateMode(string mode){if(mode is not ("all" or "default" or "manual"))throw new InvalidOperationException("请选择有效的启动连接方式。");}
}
