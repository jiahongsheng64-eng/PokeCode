using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using Microsoft.Win32.SafeHandles;

namespace PokeCode.Desktop;

// Read-only Windows preview, with the same wire format/limits as the remote reader.
internal static class LocalFilePreview
{
    private const int Chunk=131072,TextLimit=262144,ImageLimit=4194304,PdfLimit=8388608,DownloadLimit=20971520;
    private const uint ReadAccess=0x80000000,ReadAttributes=0x80,OpenReparse=0x00200000,BackupSemantics=0x02000000;
    private static string Text(JsonElement args,string key,string fallback="")=>WorkbenchLocalFiles.Text(args,key,fallback);

    internal static async Task<object> ReadAsync(string root,JsonElement args,CancellationToken ct)
    {
        try{return await Task.Run(async()=>await ReadCore(root,args,ct),ct);}
        catch(UnauthorizedAccessException){throw new InvalidOperationException("没有权限读取此文件或目录。");}
        catch(FileNotFoundException){throw new InvalidOperationException("文件不存在，请刷新目录。");}
        catch(DirectoryNotFoundException){throw new InvalidOperationException("目录不存在，请检查项目路径。");}
    }

    private static async Task<object> ReadCore(string root,JsonElement args,CancellationToken ct)
    {
        string relative=Text(args,"path"),action=Text(args,"action","list"),format=Text(args,"format","preview-v1");
        if(action is not ("list" or "read" or "diff" or "search" or "stat" or "reveal" or "editor")||relative.Length>4096||relative.IndexOfAny(['\0',':'])>=0||Path.IsPathRooted(relative)||relative.Replace('\\','/').Split('/').Contains(".."))
            throw new InvalidOperationException("无效的项目文件路径。");
        if(relative.Replace('\\','/').Split('/').Any(part=>part!="."&&(part.EndsWith(' ')||part.EndsWith('.')||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)))
            throw new InvalidOperationException("无效的项目文件路径。");
        if(!Path.IsPathFullyQualified(root)||root.StartsWith(@"\\",StringComparison.Ordinal))throw new InvalidOperationException("请选择本机磁盘上的项目目录。");
        root=Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        string path=Path.GetFullPath(Path.Combine(root,relative));
        if(!path.Equals(root,StringComparison.OrdinalIgnoreCase)&&!path.StartsWith(Path.TrimEndingDirectorySeparator(root)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("文件位于项目目录之外。");
        relative=Path.GetRelativePath(root,path);if(relative==".")relative="";
        relative=relative.Replace('\\','/');
        bool chatLink=args.TryGetProperty("chatLink",out var hint)&&hint.ValueKind==JsonValueKind.True;
        FileAttributes attributes;
        try{attributes=File.GetAttributes(path);}
        catch(IOException missing) when((missing is FileNotFoundException or DirectoryNotFoundException)&&action=="read"&&format=="preview-v1"&&relative.Length>0&&(!relative.Contains('/')||chatLink)&&!args.TryGetProperty("offset",out _)&&!args.TryGetProperty("version",out _))
        {
            // Chat sometimes supplies only a filename. Resolve within this trusted project,
            // never by guessing a root or choosing the first of several matches.
            var found=FindFile(root,relative,ct);
            if(found.Paths.Count==1&&found.Complete)
            {
                relative=found.Paths[0];path=Path.Combine(root,relative);
                attributes=File.GetAttributes(path);
            }
            else if(found.Paths.Count>0||!found.Complete)
                return new{kind="matches",path=relative,entries=found.Paths.Select(p=>new{path=p,name=Path.GetFileName(p)}).ToArray(),truncated=!found.Complete};
            else throw;
        }
        if(attributes.HasFlag(FileAttributes.ReparsePoint))throw new InvalidOperationException("链接路径不在此处预览。");
        bool directory=attributes.HasFlag(FileAttributes.Directory);
        using var lease=new DirectoryLease(directory?path:Path.GetDirectoryName(path)!,ct);
        ct.ThrowIfCancellationRequested();
        if(action=="search")return Search(root,path,args,ct);
        if(action is "reveal" or "editor")
        {
            if(action=="editor"&&directory)throw new InvalidOperationException("请选择文件。");
            var start=new ProcessStartInfo(action=="reveal"?"explorer.exe":"notepad.exe"){UseShellExecute=false};
            if(action=="reveal")start.Arguments="/select,\""+path+"\"";
            else start.ArgumentList.Add(path);
            Process.Start(start)?.Dispose();return new{ok=true};
        }
        if(action=="diff")return await Diff(root,ct);
        if(directory)return List(root,path,relative,args,ct);
        if(format is not ("preview-v1" or "download-v1"))throw new InvalidOperationException("不支持的文件预览格式。");
        return ReadFile(path,relative,args,format=="download-v1",ct);
    }

    private static (List<string> Paths,bool Complete) FindFile(string root,string name,CancellationToken ct)
    {
        // Pin the root and each visited directory; do not follow junctions or links.
        // Work is bounded even for dependency trees. Partial results always require a choice.
        using var rootLease=new DirectoryLease(root,ct);
        // Round-robin between top-level subtrees so large build/cache directories
        // cannot exhaust the entire search budget before sibling directories are visited.
        var groups=new Queue<Queue<string>>();
        var initial=new Queue<string>();initial.Enqueue(root);groups.Enqueue(initial);
        int queued=1;
        var matches=new List<string>();var clock=Stopwatch.StartNew();bool complete=true;int visited=0;
        while(groups.Count>0)
        {
            ct.ThrowIfCancellationRequested();
            if(++visited>4096||clock.ElapsedMilliseconds>2500||matches.Count>=100){complete=false;break;}
            var pending=groups.Dequeue();
            string directory=pending.Dequeue();queued--;
            try
            {
                using var lease=new DirectoryLease(directory,ct);
                string candidate=Path.Combine(directory,Path.GetFileName(name));
                string relativeCandidate=Path.GetRelativePath(root,candidate).Replace('\\','/');
                bool matchesSuffix=relativeCandidate.Equals(name,StringComparison.OrdinalIgnoreCase)||
                    relativeCandidate.EndsWith("/"+name,StringComparison.OrdinalIgnoreCase);
                try
                {
                    if(matchesSuffix)
                    {
                        var attrs=File.GetAttributes(candidate);
                        if((attrs&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0)matches.Add(relativeCandidate);
                    }
                }
                catch(FileNotFoundException){} // Expected in most visited directories.
                foreach(var child in new DirectoryInfo(directory).EnumerateDirectories())
                {
                    ct.ThrowIfCancellationRequested();
                    if(clock.ElapsedMilliseconds>2500){complete=false;break;}
                    if(child.Attributes.HasFlag(FileAttributes.ReparsePoint))continue;
                    if(queued>=8192||pending.Count>=2048){complete=false;break;}
                    if(directory==root)
                    {
                        var branch=new Queue<string>();branch.Enqueue(child.FullName);groups.Enqueue(branch);
                    }
                    else pending.Enqueue(child.FullName);
                    queued++;
                }
            }
            catch(Exception error) when(error is IOException or UnauthorizedAccessException or InvalidOperationException){complete=false;}
            if(pending.Count>0)groups.Enqueue(pending);
        }
        matches.Sort(StringComparer.OrdinalIgnoreCase);
        return (matches,complete);
    }

    private static object List(string root,string path,string relative,JsonElement args,CancellationToken ct)
    {
        string filter=Text(args,"filter");if(filter.Length>128)throw new InvalidOperationException("筛选内容过长。");
        bool hidden=!args.TryGetProperty("showHidden",out var flag)||flag.ValueKind!=JsonValueKind.False;
        var entries=new List<(bool Directory,string Name,object Value)>();
        foreach(var item in new DirectoryInfo(path).EnumerateFileSystemInfos())
        {
            ct.ThrowIfCancellationRequested();
            if(!hidden&&item.Name.StartsWith('.')||!item.Name.Contains(filter,StringComparison.OrdinalIgnoreCase))continue;
            try
            {
                var attrs=item.Attributes;bool directory=attrs.HasFlag(FileAttributes.Directory),linked=attrs.HasFlag(FileAttributes.ReparsePoint);
                entries.Add((directory,item.Name,new{name=item.Name,path=Path.GetRelativePath(root,item.FullName).Replace('\\','/'),directory,linked,
                    size=directory||linked?(long?)null:((FileInfo)item).Length,modified=item.LastWriteTimeUtc.ToString("O")}));
            }
            catch(IOException){continue;}
            catch(UnauthorizedAccessException){continue;}
            if(entries.Count>1000)break;
        }
        return new{kind="directory",path=relative,entries=entries.OrderByDescending(e=>e.Directory).ThenBy(e=>e.Name,StringComparer.OrdinalIgnoreCase).Take(300).Select(e=>e.Value).ToArray(),truncated=entries.Count>300};
    }

    private static object ReadFile(string path,string relative,JsonElement args,bool download,CancellationToken ct)
    {
        // OPEN_REPARSE_POINT prevents a raced-in file symlink being followed. Directory
        // handles above disallow deletion/renaming while any descendant is being read.
        using var handle=Open(path,ReadAccess,OpenReparse,1);
        var info=Information(handle);
        if(((FileAttributes)info.Attributes).HasFlag(FileAttributes.ReparsePoint)||((FileAttributes)info.Attributes).HasFlag(FileAttributes.Directory)||GetFileType(handle)!=1)
            throw new InvalidOperationException("此文件类型不能预览。");
        long size=((long)info.SizeHigh<<32)|info.SizeLow;
        string version=Version(info),expected=Text(args,"version");
        if(Text(args,"action")=="stat")return new{kind="file",path=relative,version,size};
        if(args.TryGetProperty("version",out var versionArg)&&(versionArg.ValueKind!=JsonValueKind.String||expected.Length>100||expected!=version))throw new InvalidOperationException("文件已更新，请刷新后重试。");
        long offset=0;
        if(args.TryGetProperty("offset",out var offsetArg)&&(!offsetArg.TryGetInt64(out offset)||offset<0))throw new InvalidOperationException("文件读取位置无效。");
        using var stream=new FileStream(handle,FileAccess.Read);
        var sample=new byte[Math.Min(512,size)];stream.ReadExactly(sample);
        var (type,media)=Media(sample);
        int limit=download?DownloadLimit:type=="image"?ImageLimit:type=="pdf"?PdfLimit:TextLimit;
        long previewSize=Math.Min(size,limit);
        var result=new Dictionary<string,object?>{{"kind","file"},{"type",type},{"mediaType",media},{"path",relative},{"name",Path.GetFileName(path)},
            {"size",size},{"modified",DateTime.FromFileTimeUtc(((long)info.WriteHigh<<32)|info.WriteLow).ToString("O")},{"version",version},{"previewSize",previewSize},{"truncated",size>limit}};
        if(download&&size>limit||!download&&(type=="binary"||type is "image" or "pdf"&&size>limit))
        {
            result["type"]="unsupported";result["reason"]=download?"文件超过20 MiB保存限制":type=="binary"?"此格式暂不支持预览":$"文件超过{limit/1048576} MiB预览限制";return result;
        }
        if(offset>previewSize)throw new InvalidOperationException("文件读取位置无效。");
        ct.ThrowIfCancellationRequested();stream.Position=offset;
        var data=new byte[Math.Min(Chunk,previewSize-offset)];stream.ReadExactly(data);
        if(version!=Version(Information(handle)))throw new InvalidOperationException("文件已更新，请刷新后重试。");
        result["content"]=Convert.ToBase64String(data);result["offset"]=offset;result["nextOffset"]=offset+data.Length<previewSize?offset+data.Length:null;
        return result;
    }

    private static object Search(string root,string directory,JsonElement args,CancellationToken ct)
    {
        string query=Text(args,"query").Trim();
        if(query.Length<1||query.Length>128)throw new InvalidOperationException("请输入1至128字的文件名。");
        var groups=new Queue<Queue<string>>();var first=new Queue<string>();first.Enqueue(directory);groups.Enqueue(first);int queued=1;
        var entries=new List<object>();var timer=Stopwatch.StartNew();int visited=0;bool truncated=false;
        while(groups.Count>0&&entries.Count<100)
        {
            if(++visited>4096||timer.ElapsedMilliseconds>2500){truncated=true;break;}
            var pending=groups.Dequeue();string current=pending.Dequeue();queued--;
            try
            {
                using var lease=new DirectoryLease(current,ct);
                foreach(var item in new DirectoryInfo(current).EnumerateFileSystemInfos())
                {
                    ct.ThrowIfCancellationRequested();
                    if(timer.ElapsedMilliseconds>2500||entries.Count>=100){truncated=true;break;}
                    if(item.Attributes.HasFlag(FileAttributes.ReparsePoint))continue;
                    bool folder=item.Attributes.HasFlag(FileAttributes.Directory);
                    if(folder){
                        if(queued<8192&&pending.Count<2048){
                            if(current==directory){var branch=new Queue<string>();branch.Enqueue(item.FullName);groups.Enqueue(branch);}
                            else pending.Enqueue(item.FullName);
                            queued++;
                        }else truncated=true;
                    }
                    else if(item.Name.Contains(query,StringComparison.OrdinalIgnoreCase))entries.Add(new{path=Path.GetRelativePath(root,item.FullName).Replace('\\','/'),name=item.Name});
                }
            }
            catch(Exception e)when(e is IOException or UnauthorizedAccessException){truncated=true;}
            if(pending.Count>0)groups.Enqueue(pending);
        }
        return new{kind="search",entries,truncated=truncated||groups.Count>0};
    }

    private static readonly SemaphoreSlim MemoryGate=new(1,1);
    internal static async Task<object> ProjectMemoryAsync(string root,JsonElement args,CancellationToken ct)
    {
        await MemoryGate.WaitAsync(ct);
        try{return await Task.Run(()=>ProjectMemory(root,args,ct),ct);}
        finally{MemoryGate.Release();}
    }

    private static bool AgyCustomization(string file)=>
        file.Length<=220&&!file.Contains('\\')&&file.Split('/').All(part=>System.Text.RegularExpressions.Regex.IsMatch(part,@"\A[A-Za-z0-9_.-]{1,80}\z")&&part is not ("." or ".."))&&
        (file is "AGENTS.md" or "GEMINI.md" or "AGENTS.md.disabled" or "GEMINI.md.disabled"||System.Text.RegularExpressions.Regex.IsMatch(file,@"\A\.agents?/(?:(?:AGENTS|GEMINI)\.md(?:\.disabled)?|(?:hooks|mcp_config|rules)\.json|(?:rules|agents|workflows)/[A-Za-z0-9_.-]+\.md(?:\.disabled)?|skills/[A-Za-z0-9_.-]+/SKILL\.md(?:\.disabled)?|agents/[A-Za-z0-9_.-]+/agent\.md(?:\.disabled)?)\z"));

    internal static async Task<object> ProjectAgyCustomizationAsync(string root,JsonElement args,CancellationToken ct)
    {
        await MemoryGate.WaitAsync(ct);
        try{return await Task.Run<object>(()=>{
            string op=Text(args,"op");
            if(op=="files-list")
            {
                using var rootLease=new DirectoryLease(root,ct);
                var names=new HashSet<string>(["AGENTS.md","GEMINI.md",".agents/hooks.json",".agents/mcp_config.json"],StringComparer.Ordinal);
                foreach(string name in new[]{"AGENTS.md.disabled","GEMINI.md.disabled"})if(File.Exists(Path.Combine(root,name)))names.Add(name);
                foreach(var prefix in new[]{".agents",".agent"})foreach(var kind in new[]{"rules","skills","agents","workflows"})
                {
                    string folder=Path.Combine(root,prefix,kind);if(!Directory.Exists(folder))continue;
                    try{
                        using var folderLease=new DirectoryLease(folder,ct);
                        foreach(string path in Directory.EnumerateFiles(folder,"*",new EnumerationOptions{RecurseSubdirectories=true,MaxRecursionDepth=1,AttributesToSkip=FileAttributes.ReparsePoint,IgnoreInaccessible=true}).Take(500))
                        {ct.ThrowIfCancellationRequested();string relative=Path.GetRelativePath(root,path).Replace('\\','/');if(AgyCustomization(relative))names.Add(relative);}
                    }catch(IOException){}catch(InvalidOperationException){}
                }
                return new{scope="project",@base=root,files=names.OrderBy(v=>v,StringComparer.Ordinal).Select(path=>new{path,exists=File.Exists(Path.Combine(root,path)),disabled=path.EndsWith(".disabled",StringComparison.Ordinal)}).ToArray()};
            }
            if(op is not ("file-read" or "file-write" or "file-toggle"))throw new InvalidOperationException("未知项目自定义操作。");
            string file=Text(args,"path");if(!AgyCustomization(file))throw new InvalidOperationException("仅允许访问 AGY 项目自定义文件。");
            if(op=="file-toggle"){
                if(!file.EndsWith(".md",StringComparison.Ordinal)&&!file.EndsWith(".md.disabled",StringComparison.Ordinal))throw new InvalidOperationException("仅能启停 Markdown 自定义文件。");
                var snapshot=JsonSerializer.SerializeToElement(ProjectMemory(root,JsonSerializer.SerializeToElement(new{file,mode="read"}),ct,true));
                if(!snapshot.GetProperty("exists").GetBoolean()||Text(args,"version")!=snapshot.GetProperty("version").GetString())throw new InvalidOperationException("文件已更改，请重新读取。");
                string name=file.EndsWith(".disabled",StringComparison.Ordinal)?file[..^9]:file+".disabled";
                string source=Path.Combine(root,file),target=Path.Combine(root,name);using var held=new DirectoryLease(Path.GetDirectoryName(source)!,ct);
                if(File.Exists(target))throw new InvalidOperationException("已有同名文件，未覆盖。");File.Move(source,target);
                return new{path=name,disabled=name.EndsWith(".disabled",StringComparison.Ordinal),version=snapshot.GetProperty("version").GetString()};
            }
            var request=JsonSerializer.SerializeToElement(new{file,mode=op=="file-write"?"save":"read",version=Text(args,"version"),text=Text(args,"text")});
            return ProjectMemory(root,request,ct,true);
        },ct);}
        finally{MemoryGate.Release();}
    }

    private static DirectoryLease CreatePinnedDirectory(string root,string parent,CancellationToken ct)
    {
        var held=new DirectoryLease(root,ct);string current=root;
        try{
            string relative=Path.GetRelativePath(root,parent);
            foreach(string part in relative=="."?[]:relative.Split(Path.DirectorySeparatorChar))
            {current=Path.Combine(current,part);if(!Directory.Exists(current))Directory.CreateDirectory(current);var next=new DirectoryLease(current,ct);held.Dispose();held=next;}
            return held;
        }catch{held.Dispose();throw;}
    }

    private static object ProjectMemory(string root,JsonElement args,CancellationToken ct,bool antigravity=false)
    {
        string file=Text(args,"file","CLAUDE.md"),mode=Text(args,"mode","read");
        if((antigravity?!AgyCustomization(file):file is not ("CLAUDE.md" or ".claude/CLAUDE.md"))||mode is not ("read" or "save"))throw new InvalidOperationException("未知记忆文件操作。");
        using var rootLease=new DirectoryLease(root,ct);
        string path=Path.Combine(root,file),parent=Path.GetDirectoryName(path)!;
        bool exists=File.Exists(path);
        if(!Directory.Exists(parent)&&mode=="read")return new{path,text="",version="missing",exists=false};
        using var parentLease=mode=="save"?CreatePinnedDirectory(root,parent,ct):new DirectoryLease(parent,ct);
        byte[] ReadBytes()
        {
            if(!File.Exists(path))return [];
            using var handle=Open(path,ReadAccess,OpenReparse,1);
            var info=Information(handle);
            if(((FileAttributes)info.Attributes).HasFlag(FileAttributes.ReparsePoint))throw new InvalidOperationException("请直接编辑记忆文件，不能写入链接路径。");
            long length=((long)info.SizeHigh<<32)|info.SizeLow;
            if(length>262144)throw new InvalidOperationException("记忆文件超过256 KiB。");
            using var stream=new FileStream(handle,FileAccess.Read);var bytes=new byte[length];stream.ReadExactly(bytes);return bytes;
        }
        var data=ReadBytes();exists=File.Exists(path);string version=exists?Convert.ToHexString(SHA256.HashData(data)):"missing";
        string content=new UTF8Encoding(false,true).GetString(data).TrimStart('\uFEFF');
        if(mode=="save")
        {
            if(Text(args,"version")!=version)throw new InvalidOperationException("文件已在其他地方修改，请复制草稿后重新读取。");
            content=Text(args,"text");var bytes=new UTF8Encoding(false,true).GetBytes(content);
            if(antigravity&&file.EndsWith(".json",StringComparison.Ordinal)){using var json=JsonDocument.Parse(content);if(json.RootElement.ValueKind!=JsonValueKind.Object)throw new InvalidOperationException("原生配置必须是 JSON 对象。");}
            if(bytes.Length>262144)throw new InvalidOperationException("记忆文件超过256 KiB。");
            string temporary=Path.Combine(parent,".memory-"+Guid.NewGuid().ToString("N"));
            try
            {
                File.WriteAllBytes(temporary,bytes);
                var current=ReadBytes();string latest=File.Exists(path)?Convert.ToHexString(SHA256.HashData(current)):"missing";
                if(latest!=version)throw new InvalidOperationException("文件已更改，请重新读取。");
                File.Move(temporary,path,true);data=bytes;version=Convert.ToHexString(SHA256.HashData(bytes));exists=true;
            }
            finally{if(File.Exists(temporary))File.Delete(temporary);}
        }
        return new{path,text=content,version,exists};
    }

    private static (string,string) Media(byte[] sample)
    {
        var s=sample.AsSpan();string ascii=Encoding.ASCII.GetString(sample);
        if(s.StartsWith(new byte[]{137,80,78,71,13,10,26,10}))return ("image","image/png");
        if(s.StartsWith(new byte[]{255,216,255}))return ("image","image/jpeg");
        if(ascii.StartsWith("GIF87a")||ascii.StartsWith("GIF89a"))return ("image","image/gif");
        if(ascii.StartsWith("RIFF")&&s.Length>=12&&ascii.Substring(8,4)=="WEBP")return ("image","image/webp");
        if(ascii.StartsWith("BM")&&s.Length>=26&&BitConverter.ToInt32(sample,14) is 12 or 40 or 52 or 56 or 64 or 108 or 124)return ("image","image/bmp");
        if(s.StartsWith(new byte[]{0,0,1,0}))return ("image","image/x-icon");
        if(ascii.TrimStart().StartsWith("%PDF-"))return ("pdf","application/pdf");
        if(!s.StartsWith(new byte[]{255,254})&&!s.StartsWith(new byte[]{254,255})&&sample.Any(b=>b<9||b>13&&b<32))return ("binary","application/octet-stream");
        return ("text","text/plain");
    }

    private static async Task<object> Diff(string root,CancellationToken ct)
    {
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);deadline.CancelAfter(TimeSpan.FromSeconds(12));
        using var process=new Process{StartInfo=new("git.exe"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8}};
        foreach(string arg in new[]{"-C",root,"diff","--no-ext-diff","--no-textconv","--no-color","--","."})process.StartInfo.ArgumentList.Add(arg);
        try
        {
            process.Start();
            using var cancel=deadline.Token.Register(()=>{try{if(!process.HasExited)process.Kill(true);}catch(InvalidOperationException){}catch(Win32Exception){}});
            var stdout=ReadBounded(process.StandardOutput,TextLimit,deadline.Token);
            var stderr=ReadBounded(process.StandardError,8192,deadline.Token);
            await process.WaitForExitAsync(deadline.Token);var value=await stdout;await stderr;
            if(process.ExitCode!=0)throw new InvalidOperationException("无法读取 Git 改动，请确认目录是 Git 仓库。");
            return new{kind="diff",path="工作区改动",text=value.Text,truncated=value.Truncated};
        }
        catch(Win32Exception){throw new InvalidOperationException("本机 Git 不可用，请检查安装。");}
    }

    private static async Task<(string Text,bool Truncated)> ReadBounded(StreamReader reader,int limit,CancellationToken ct)
    {
        var text=new StringBuilder();var buffer=new char[4096];bool truncated=false;int read;
        while((read=await reader.ReadAsync(buffer.AsMemory(),ct))>0){int take=Math.Min(read,limit-text.Length);text.Append(buffer,0,take);truncated|=take<read;}
        return (text.ToString(),truncated);
    }

    private sealed class DirectoryLease:IDisposable
    {
        private readonly List<SafeFileHandle> handles=[];
        internal DirectoryLease(string directory,CancellationToken ct)
        {
            var parents=new Stack<string>();for(var item=new DirectoryInfo(directory);item!=null;item=item.Parent)parents.Push(item.FullName);
            try{foreach(var path in parents){ct.ThrowIfCancellationRequested();var handle=Open(path,ReadAttributes,BackupSemantics|OpenReparse);handles.Add(handle);var attrs=(FileAttributes)Information(handle).Attributes;if(attrs.HasFlag(FileAttributes.ReparsePoint)||!attrs.HasFlag(FileAttributes.Directory))throw new InvalidOperationException("链接路径不在此处预览。");}}
            catch{Dispose();throw;}
        }
        public void Dispose(){foreach(var handle in handles)handle.Dispose();}
    }

    private static SafeFileHandle Open(string path,uint access,uint flags,uint share=3)
    {
        var handle=CreateFile(path,access,share,IntPtr.Zero,3,flags,IntPtr.Zero);
        if(handle.IsInvalid){int error=Marshal.GetLastWin32Error();handle.Dispose();throw new IOException("无法读取本机项目文件："+new Win32Exception(error).Message);}
        return handle;
    }
    private static FileInformation Information(SafeFileHandle handle)
    {
        if(!GetFileInformationByHandle(handle,out var info))throw new IOException("无法检查文件状态。");return info;
    }
    private static string Version(FileInformation i)=>$"{((long)i.SizeHigh<<32)|i.SizeLow}:{((long)i.WriteHigh<<32)|i.WriteLow}:{i.IndexHigh}:{i.IndexLow}";
    [StructLayout(LayoutKind.Sequential)] private struct FileInformation
    {
        internal uint Attributes,CreationLow,CreationHigh,AccessLow,AccessHigh,WriteLow,WriteHigh,Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll",EntryPoint="CreateFileW",CharSet=CharSet.Unicode,SetLastError=true)] private static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInformation info);
    [DllImport("kernel32.dll")] private static extern uint GetFileType(SafeFileHandle handle);
}
