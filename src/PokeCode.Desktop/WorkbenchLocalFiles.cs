using System.Text.Json;

namespace PokeCode.Desktop;

// Only authenticated project/thread responses may register a local preview root.
// The WebView supplies record IDs and relative paths, never filesystem authority.
internal sealed class WorkbenchLocalFiles
{
    private sealed record Workspace(string Root,string Target,string Project);
    private readonly Dictionary<string,Workspace> projects=new(StringComparer.Ordinal);
    private readonly Dictionary<string,Workspace> threads=new(StringComparer.Ordinal);
    private object? scope;

    internal static string Text(JsonElement value,string key,string fallback="")=>
        value.ValueKind==JsonValueKind.Object&&value.TryGetProperty(key,out var field)&&field.ValueKind==JsonValueKind.String?field.GetString()??fallback:fallback;

    private void Bind(object current)
    {
        if(ReferenceEquals(scope,current))return;
        scope=current;projects.Clear();threads.Clear();
    }

    internal void Observe(object current,string action,JsonElement value)
    {
        Bind(current);
        if(action=="state")
        {
            Replace(projects,value,"projects");Replace(threads,value,"threads");
        }
        else if(action=="projects")Remember(projects,value);
        else if(action is "thread" or "create" or "update")Remember(threads,value);
    }

    private static void Replace(Dictionary<string,Workspace> records,JsonElement value,string property)
    {
        records.Clear();
        if(value.TryGetProperty(property,out var rows)&&rows.ValueKind==JsonValueKind.Array)
            foreach(var row in rows.EnumerateArray().Take(500))Remember(records,row);
    }

    private static void Remember(Dictionary<string,Workspace> records,JsonElement value)
    {
        string id=Text(value,"id");if(id.Length==0)return;
        bool archived=value.TryGetProperty("archived",out var a)&&(a.ValueKind==JsonValueKind.True||a.ValueKind==JsonValueKind.Number&&a.TryGetInt32(out var n)&&n!=0);
        if(archived){records.Remove(id);return;}
        if(records.Count>=500&&!records.ContainsKey(id))records.Remove(records.Keys.First());
        records[id]=new(Text(value,"workspace"),Text(value,"target"),Text(value,"projectId"));
    }

    internal bool TryResolve(object current,JsonElement args,out string root)
    {
        return TryResolveWorkspace(current,args,out root,out var target)&&target=="local";
    }

    internal bool TryResolveWorkspace(object current,JsonElement args,out string root,out string target)
    {
        Bind(current);root="";target="";
        string thread=Text(args,"thread"),project=Text(args,"projectId");
        Workspace? record;
        if(thread.Length>0)
        {
            if(!threads.TryGetValue(thread,out record))return false;
            if(project.Length>0&&record.Project!=project)throw new InvalidOperationException("会话与项目不匹配。");
        }
        else if(!projects.TryGetValue(project,out record))return false;
        if(record.Root.Length==0)return false;
        root=record.Root;target=record.Target;return true;
    }
}
