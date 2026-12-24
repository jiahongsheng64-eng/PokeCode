using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace PokeCode.Desktop;

// Only display metadata is cached; credentials and device proofs are excluded.
internal sealed class WorkbenchModelCache(string directory)
{
    private string PathName=>Path.Combine(directory,"workbench-models.json");
    private static readonly Regex ModelId=new(@"\A[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}(?:\[1m\])?\z");
    private static readonly HashSet<string> Levels=["low","medium","high","xhigh","max"];
    internal static string Scope(object remote)=>Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(remote))).ToLowerInvariant();
    private static string? Text(JsonNode? node,int limit=2000)=>node is JsonValue value&&value.TryGetValue<string>(out var text)?text[..Math.Min(limit,text.Length)]:null;
    private static JsonArray Strings(JsonNode? node,int limit=64)=>new((node as JsonArray??[]).Select(x=>Text(x,160)).Where(x=>x!=null).Distinct().Take(limit).Select(x=>(JsonNode?)JsonValue.Create(x)).ToArray());
    private static JsonArray Models(JsonNode? node)
    {
        var result=new JsonArray();var ids=new HashSet<string>();
        foreach(var row in (node as JsonArray??[]).Take(200))
        {
            if(row is not JsonObject)continue;
            var id=Text(row["id"],170);if(id==null||!ModelId.IsMatch(id)||id.Contains("classifier")||!ids.Add(id))continue;
            var item=new JsonObject{["id"]=id,["display_name"]=Text(row["display_name"],160)??id};
            foreach(var key in new[]{"description","native_model"})if(Text(row[key]) is {} value)item[key]=value;
            item["aliases"]=Strings(row["aliases"]);item["supported_effort_levels"]=new JsonArray(Strings(row["supported_effort_levels"]).Where(x=>Levels.Contains(Text(x)??"")).Select(x=>x?.DeepClone()).ToArray());
            result.Add(item);
        }
        return result;
    }
    private static JsonObject Capabilities(JsonNode? node)
    {
        var value=node as JsonObject;
        var labels=new JsonObject();
        if(value?["permission_labels"] is JsonObject source)
            foreach(var pair in source.Take(32))if(pair.Key.Length<=80&&pair.Value is JsonArray row&&row.Count>=2&&Text(row[0],160) is {} name&&Text(row[1],600) is {} note)labels[pair.Key]=new JsonArray(name,note);
        return new(){["permission_modes"]=Strings(value?["permission_modes"]),["permission_labels"]=labels,["default_permission"]=Text(value?["default_permission"],80),["default_model"]=Text(value?["default_model"],160),["cli_version"]=Text(value?["cli_version"],160)??""};
    }
    internal JsonElement? Read(string scope)
    {
        try
        {
            var file=new FileInfo(PathName);if(!file.Exists||file.Length>1_000_000)return null;
            var value=JsonNode.Parse(File.ReadAllBytes(PathName)) as JsonObject;if(Text(value?["scope"],100)!=scope||(int?)value?["version"]!=1)return null;
            var models=Models(value?["catalog"]?["data"]);if(models.Count==0)return null;
            return JsonSerializer.SerializeToElement(new JsonObject{["scope"]=scope,["catalog"]=new JsonObject{["data"]=models},["capabilities"]=Capabilities(value?["capabilities"]),["savedAt"]=value?["savedAt"]?.DeepClone(),["source"]="cache"});
        }
        catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or FormatException or OverflowException){return null;}
    }
    internal void Save(string scope,JsonElement response,bool force)
    {
        if(!force&&Read(scope)!=null)return;
        var value=JsonNode.Parse(response.GetRawText()) as JsonObject;var models=Models(value?["catalog"]?["data"]);if(models.Count==0)return;
        var data=new JsonObject{["version"]=1,["scope"]=scope,["savedAt"]=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),["catalog"]=new JsonObject{["data"]=models},["capabilities"]=Capabilities(value?["capabilities"])};
        var text=data.ToJsonString();if(System.Text.Encoding.UTF8.GetByteCount(text)>1_000_000)throw new InvalidOperationException("模型目录超过本机快照大小限制。");
        Directory.CreateDirectory(directory);var temporary=PathName+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{File.WriteAllText(temporary,text);File.Move(temporary,PathName,true);}finally{if(File.Exists(temporary))File.Delete(temporary);}
    }
    internal static JsonElement FromProfile(string scope,JsonNode? rows)
    {
        var data=new JsonArray();var ids=new HashSet<string>();
        foreach(var row in (rows as JsonArray??[]).Take(200))
        {
            if(row is not JsonObject)continue;
            var name=Text(row["name"],170);if(name==null||name.Contains("ultracode")||name.Contains("classifier"))continue;
            var id=Text(row["behavesAs"],170)??name;if(id.StartsWith("safecode-cloudcli-",StringComparison.Ordinal))id=id[18..];
            if(!ModelId.IsMatch(id)||!ids.Add(id))continue;
            data.Add(new JsonObject{["id"]=id,["display_name"]=Text(row["labelOverride"],160)??id,["aliases"]=new JsonArray(name),["supported_effort_levels"]=new JsonArray()});
        }
        return JsonSerializer.SerializeToElement(new JsonObject{["scope"]=scope,["catalog"]=new JsonObject{["data"]=data},["capabilities"]=Capabilities(null),["source"]="profile"});
    }
}
