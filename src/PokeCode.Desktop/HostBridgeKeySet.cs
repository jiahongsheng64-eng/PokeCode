using System.Buffers.Binary;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PokeCode.Desktop;

internal static class HostBridgeKeySet
{
    internal const int MaximumKeys=16;
    internal static JsonDocument ParseMetadata(byte[] bytes)
    {
        // Windows PowerShell 5 writes UTF-8 JSON with a BOM; preserve old bytes for rollback.
        ReadOnlyMemory<byte> payload=bytes;
        if(bytes.AsSpan().StartsWith(new byte[]{0xef,0xbb,0xbf}))payload=payload[3..];
        return JsonDocument.Parse(payload);
    }
    internal static string Normalize(string key)
    {
        if(key==null||key.Length>4096||!Regex.IsMatch(key,@"\Assh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]*)?\z"))throw new InvalidDataException("本机访问公钥格式无效。");
        var parts=key.Split(' ',StringSplitOptions.RemoveEmptyEntries);
        byte[] data;
        try{data=Convert.FromBase64String(parts[1]);}catch(FormatException){throw new InvalidDataException("本机访问公钥编码无效。");}
        if(data.Length!=51||BinaryPrimitives.ReadInt32BigEndian(data)!=11||Encoding.ASCII.GetString(data,4,11)!="ssh-ed25519"||BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(15))!=32)
            throw new InvalidDataException("本机访问公钥必须是完整的Ed25519公钥。");
        return "ssh-ed25519 "+Convert.ToBase64String(data);
    }
    internal static string Hash(string key)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Normalize(key))));
    internal static string[] Parse(string text)
    {
        var keys=text.Split(['\r','\n'],StringSplitOptions.RemoveEmptyEntries).Select(Normalize).Distinct(StringComparer.Ordinal).ToArray();
        if(keys.Length is <1 or >MaximumKeys)throw new InvalidDataException("本机访问公钥数量无效。");
        return keys;
    }
    internal static string[] Hashes(JsonElement metadata)
    {
        if(!metadata.TryGetProperty("Version",out var version)||!version.TryGetInt32(out int number)||number is not (2 or 3))throw new InvalidDataException("本机访问配置版本无效。");
        string[] hashes;
        if(number==2)hashes=[metadata.GetProperty("PublicKeyHash").GetString()??""];
        else
        {
            var entries=metadata.GetProperty("PublicKeyHashes");
            if(entries.ValueKind!=JsonValueKind.Array)throw new InvalidDataException("本机访问公钥列表无效。");
            hashes=entries.EnumerateArray().Select(v=>v.GetString()??"").ToArray();
        }
        if(hashes.Length is <1 or >MaximumKeys||hashes.Distinct(StringComparer.Ordinal).Count()!=hashes.Length||hashes.Any(v=>!Regex.IsMatch(v,@"\A[A-F0-9]{64}\z")))
            throw new InvalidDataException("本机访问公钥摘要无效。");
        return hashes;
    }
    internal static bool Accepts(JsonElement metadata,string key)
    {
        try{return Hashes(metadata).Contains(Hash(key),StringComparer.Ordinal);}
        catch(Exception error)when(error is InvalidDataException or FormatException or InvalidOperationException or KeyNotFoundException){return false;}
    }
    internal static string[] Change(string[] keys,string key,bool remove)
    {
        key=Normalize(key);var next=keys.Select(Normalize).Distinct(StringComparer.Ordinal).Where(v=>!remove||v!=key).ToList();
        if(!remove&&!next.Contains(key))next.Add(key);
        if(next.Count is <1 or >MaximumKeys)throw new InvalidDataException("公钥更新超过范围，停用最后一个连接应通过关闭租约完成。");
        return next.ToArray();
    }
}
