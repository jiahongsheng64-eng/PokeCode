using System.Text.Json;

namespace PokeCode.Desktop;

internal sealed record OutputNotice(string Thread,string Title,string Context,string Kind);

// Notifications follow the root turn's durable completion, never individual child events.
internal sealed class OutputNotificationTracker
{
    private sealed record Seen(string Run,string Status,bool Ready);
    private readonly Dictionary<string,Seen> seen=new();
    private string scope="";
    private long baseline;
    private static string Text(JsonElement e,string key)=>e.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
    private static long Number(JsonElement e,string key)=>e.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.Number&&v.TryGetInt64(out var n)?n:0;

    internal IReadOnlyList<OutputNotice> Observe(string current,JsonElement snapshot)
    {
        bool first=scope!=current;
        if(first){seen.Clear();scope=current;baseline=Number(snapshot,"observedAt")/1000;if(baseline<=0)baseline=DateTimeOffset.UtcNow.ToUnixTimeSeconds();}
        var notices=new List<OutputNotice>();var present=new HashSet<string>();
        if(!snapshot.TryGetProperty("threads",out var rows)||rows.ValueKind!=JsonValueKind.Array)return notices;
        foreach(var row in rows.EnumerateArray())
        {
            string thread=Text(row,"id"),run=Text(row,"run"),status=Text(row,"status");if(thread.Length==0||run.Length==0)continue;
            bool ready=status=="completed"&&row.TryGetProperty("completionReady",out var flag)&&flag.ValueKind==JsonValueKind.True&&Number(row,"activeRuns")==0&&Number(row,"openTasks")==0;
            seen.TryGetValue(thread,out var prior);seen[thread]=new(run,status,ready);present.Add(thread);
            bool same=prior?.Run==run;
            bool relevant=same||Number(row,"created")>=baseline;
            if(first||!relevant)continue;
            bool changed=!same||prior?.Status!=status;
            string? label=ready&&(!same||prior?.Ready!=true)?"本轮任务已完成":
                changed&&status=="waiting"?"需要你的确认":changed&&status is "failed" or "interrupted"?"任务需要处理":null;
            if(label==null)continue;
            string context=string.Join(" · ",new[]{Text(row,"projectName"),Text(row,"title")}.Where(s=>s.Length>0));
            if(ready)
            {
                string title=Text(row,"title").Trim();
                string reply=Text(row,"replyPreview").Trim();
                context=reply.Length>0?reply:label;
                label=title.Length>0?title:"未命名会话";
            }
            notices.Add(new(thread,label,context,status));
        }
        foreach(string key in seen.Keys.Where(k=>!present.Contains(k)).ToArray())seen.Remove(key);
        return notices;
    }
}
