using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace PokeCode.Desktop;
internal sealed record HostBridgeRequest(string Nonce,string Sid,int Port,string PublicKey,string Operation="install",string? LeaseNonce=null);
internal sealed record ReusableHostBridge(string Nonce,int Port,string Username,string Sid,string HostKey);
internal sealed class HostBridgeSetupRequiredException(string message):IOException(message);
internal static class HostBridgeInstaller
{
    internal const string PayloadSha256="b67ff8becd203502190ec42ac7787c24c2cd3325ed7700485fe7a1c83d2a7957";
    internal static string Root=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),"SafeCodeHostBridge");
    private static readonly SecurityIdentifier Admins=new("S-1-5-32-544"),SystemSid=new("S-1-5-18"),Users=new("S-1-5-32-545");
    internal static string Script(string name)
    {using var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("PokeCode.Desktop.PowerShell."+name+".ps1")??throw new IOException("缺少本机控制安装模块。");using var reader=new StreamReader(stream);return reader.ReadToEnd();}
    internal static ReusableHostBridge? Reusable(string publicKey,string sid)
    {
        if(!Directory.Exists(Root)||(File.GetAttributes(Root)&FileAttributes.ReparsePoint)!=0)return null;
        var owner=new DirectoryInfo(Root).GetAccessControl().GetOwner(typeof(SecurityIdentifier));
        if(owner==null||(!owner.Equals(Admins)&&!owner.Equals(SystemSid)))return null;
        string path=Path.Combine(Root,"result.json"),broker=Path.Combine(Root,"broker.ps1"),lease=Path.Combine(Root,"lease");
        if(!File.Exists(path)||!File.Exists(broker)||!File.Exists(lease)||!File.Exists(Path.Combine(Root,"bin","OpenSSH-Win64","sshd.exe")))return null;
        if(new[]{path,broker,lease}.Any(p=>(File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0))return null;
        string installedBroker=File.ReadAllText(broker,Encoding.UTF8);
        // Keep the broker script (including its internal type name) stable across branding changes.
        if(!SameBroker(installedBroker,Script("HostBridgeBroker")))return null;
        using var document=JsonDocument.Parse(File.ReadAllText(path));
        return ParseReusable(document.RootElement,publicKey,sid,Environment.UserName,Hash(installedBroker));
    }
    // Git checkouts and cross-platform build archives can use different line endings.
    // Only CRLF/LF equivalence is allowed; the installed bytes must still match result.json.
    internal static bool SameBroker(string installed,string expected)=>
        installed.Replace("\r\n","\n").Equals(expected.Replace("\r\n","\n"),StringComparison.Ordinal);
    private static string Hash(string text)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    internal static ReusableHostBridge? ParseReusable(JsonElement value,string publicKey,string sid,string username,string expectedBrokerHash)
    {
        if(value.ValueKind!=JsonValueKind.Object)return null;
        string Read(string name)=>value.TryGetProperty(name,out var item)&&item.ValueKind==JsonValueKind.String?item.GetString()??"":"";
        if(!value.TryGetProperty("Version",out var version)||version.ValueKind!=JsonValueKind.Number||!version.TryGetInt32(out int schema)||schema is not (2 or 3)||Read("Sid")!=sid||
            !HostBridgeKeySet.Accepts(value,publicKey)||Read("BrokerHash")!=expectedBrokerHash||
            !Read("Username").Equals(username,StringComparison.OrdinalIgnoreCase)||!value.TryGetProperty("Ready",out var ready)||ready.ValueKind!=JsonValueKind.True)return null;
        string nonce=Read("Nonce"),hostKey=Read("HostKey");
        if(!value.TryGetProperty("Port",out var portValue)||portValue.ValueKind!=JsonValueKind.Number||!portValue.TryGetInt32(out int port))return null;
        if(!Regex.IsMatch(nonce,@"\A[a-f0-9]{32}\z")||port is <49152 or >65535||!Regex.IsMatch(hostKey,@"\Assh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]*)?\z"))return null;
        return new(nonce,port,Read("Username"),sid,hostKey);
    }
    internal static async Task<int> RunAsync(string requestPath)
    {
        string requestNonce="";bool canReport=false;
        try
        {
            using var identity=WindowsIdentity.GetCurrent();
            if(!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))throw new InvalidOperationException("部署本机 SSH 需要 Windows 管理员授权。");
            string allowed=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode","HostBridge");
            requestPath=Path.GetFullPath(requestPath);
            if(Path.GetDirectoryName(requestPath)!=allowed||!Regex.IsMatch(Path.GetFileName(requestPath),@"\Arequest-[a-f0-9]{32}\.json\z")||new FileInfo(requestPath).Length>8192)throw new InvalidDataException("本机控制安装请求无效。");
            var request=JsonSerializer.Deserialize<HostBridgeRequest>(await File.ReadAllTextAsync(requestPath))??throw new InvalidDataException("本机控制请求为空。");
            if(request.Sid!=identity.User?.Value||request.Port<49152||request.Port>65535||!Regex.IsMatch(request.Nonce,@"\A[a-f0-9]{32}\z")||!Regex.IsMatch(request.PublicKey,@"\Assh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]*)?\z"))throw new InvalidDataException("本机控制安装身份或参数无效。");
            if(!Regex.IsMatch(Environment.UserName,@"\A[a-zA-Z0-9_.@-]{1,128}\z"))throw new InvalidDataException("当前 Windows 账户类型暂不支持本机 SSH 控制。");
            requestNonce=request.Nonce;
            if(request.Operation!="install")
            {
                if(request.Operation is not ("add-key" or "remove-key"))throw new InvalidDataException("不支持此本机访问配置操作。");
                canReport=Directory.Exists(Root);UpdateActiveKey(request);return 0;
            }
            if(Directory.Exists(Root))
            {
                if((File.GetAttributes(Root)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机控制管理目录不能是链接。");
                var owner=new DirectoryInfo(Root).GetAccessControl().GetOwner(typeof(SecurityIdentifier));
                if(owner==null||(!owner.Equals(Admins)&&!owner.Equals(SystemSid)))throw new IOException("本机控制管理目录所有者异常，未执行管理员写入。");
                string active=Path.Combine(Root,"active.json"),lease=Path.Combine(Root,"lease");
                if(File.Exists(active)&&File.Exists(lease)&&DateTime.UtcNow-File.GetLastWriteTimeUtc(lease)<TimeSpan.FromSeconds(35))
                {
                    using var state=JsonDocument.Parse(File.ReadAllText(active));
                    if(File.ReadAllText(lease).Trim()==state.RootElement.GetProperty("Nonce").GetString())throw new IOException("已有本机控制会话，请先停用。");
                }
            }
            Directory.CreateDirectory(Root);SecureDirectory(Root);
            canReport=true;
            string zip=Path.Combine(AppContext.BaseDirectory,"Payloads","openssh","OpenSSH-Win64.zip");
            using(var input=new FileStream(zip,FileMode.Open,FileAccess.Read,FileShare.Read))
            {
                if(!Convert.ToHexString(await SHA256.HashDataAsync(input)).Equals(PayloadSha256,StringComparison.OrdinalIgnoreCase))throw new IOException("随包 OpenSSH 校验失败，未执行安装。");
                input.Position=0;string binary=Path.Combine(Root,"bin");
                if(Directory.Exists(binary)&&(File.GetAttributes(binary)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机 SSH 程序目录不能是链接。");
                // No upstream install-sshd script: preserve existing SSH services.
                if(!Directory.Exists(binary)){Directory.CreateDirectory(binary);using var archive=new ZipArchive(input,ZipArchiveMode.Read,true);archive.ExtractToDirectory(binary);}
                SecureBinaryTree(binary);
            }
            await File.WriteAllTextAsync(Path.Combine(Root,"broker.ps1"),Script("HostBridgeBroker"),new UTF8Encoding(true));
            SecureFile(Path.Combine(Root,"broker.ps1"),request.Sid);
            await File.WriteAllTextAsync(Path.Combine(Root,"request.json"),JsonSerializer.Serialize(new{request.Nonce,request.Sid,request.Port,request.PublicKey,Username=Environment.UserName}));
            SecureFile(Path.Combine(Root,"request.json"));
            string script=Script("HostBridgeInstall");
            var start=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe")){UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true,RedirectStandardOutput=true};
            // The desktop may inherit PowerShell 7's module path. This helper runs Windows PowerShell 5.
            start.Environment["PSModulePath"]=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","Modules");
            foreach(string arg in new[]{"-NoProfile","-NonInteractive","-EncodedCommand",Convert.ToBase64String(Encoding.Unicode.GetBytes(script))})start.ArgumentList.Add(arg);
            using var process=Process.Start(start)??throw new IOException("无法启动本机 SSH 安装任务。");
            var output=process.StandardOutput.ReadToEndAsync();var error=process.StandardError.ReadToEndAsync();await process.WaitForExitAsync();
            await output;string stderr=await error;
            if(process.ExitCode!=0){try{File.WriteAllText(Path.Combine(Root,"lease"),"stopped:"+request.Nonce);}catch{}throw new IOException("本机 SSH 配置失败："+ReadablePowerShellError(stderr));}
            return 0;
        }
        catch(Exception error){if(canReport)try{string path=Path.Combine(Root,"last-error.json");await File.WriteAllTextAsync(path,JsonSerializer.Serialize(new{Nonce=requestNonce,Message=error.Message}));SecureFile(path,WindowsIdentity.GetCurrent().User!.Value);}catch{}System.Windows.MessageBox.Show(error.Message,"本机远程控制部署失败");return 1;}
    }
    internal static async Task UpdateKeyAsync(string publicKey,string leaseNonce,int port,string sid,bool remove,bool allowPrompt,CancellationToken ct)
    {
        publicKey=HostBridgeKeySet.Normalize(publicKey);
        var request=new HostBridgeRequest(Guid.NewGuid().ToString("N"),sid,port,publicKey,remove?"remove-key":"add-key",leaseNonce);
        using var identity=WindowsIdentity.GetCurrent();
        if(new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)){UpdateActiveKey(request);return;}
        if(!allowPrompt)throw new HostBridgeSetupRequiredException("首次同时接入多台服务器需要更新本机公钥授权，请在账号面板点击连接完成一次管理员确认。");
        string directory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode","HostBridge");Directory.CreateDirectory(directory);
        string path=Path.Combine(directory,"request-"+request.Nonce+".json");
        try
        {
            await File.WriteAllTextAsync(path,JsonSerializer.Serialize(request),ct);
            var start=new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=true,Verb="runas",WorkingDirectory=AppContext.BaseDirectory};
            start.ArgumentList.Add("--host-bridge-install");start.ArgumentList.Add(path);
            using var process=Process.Start(start)??throw new IOException("未启动本机公钥授权任务。");await process.WaitForExitAsync(ct);
            if(process.ExitCode!=0)throw new IOException("本机公钥授权未完成，原服务器连接已保留。");
            var metadata=Reusable(publicKey,sid);
            if(!remove&&(metadata==null||metadata.Nonce!=leaseNonce||metadata.Port!=port))throw new IOException("本机公钥授权结果不匹配。");
        }
        finally{File.Delete(path);}
    }
    private static void UpdateActiveKey(HostBridgeRequest request)
    {
        using var identity=WindowsIdentity.GetCurrent();
        if(!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)||request.Sid!=identity.User?.Value)
            throw new InvalidDataException("本机公钥更新身份无效。");
        if(!Regex.IsMatch(request.LeaseNonce??"",@"\A[a-f0-9]{32}\z")||request.Port is <49152 or >65535||request.Operation is not ("add-key" or "remove-key"))
            throw new InvalidDataException("本机公钥更新请求无效。");
        if(!Directory.Exists(Root)||(File.GetAttributes(Root)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机访问目录无效。");
        var owner=new DirectoryInfo(Root).GetAccessControl().GetOwner(typeof(SecurityIdentifier));
        if(owner==null||(!owner.Equals(Admins)&&!owner.Equals(SystemSid)))throw new IOException("本机访问目录归属无效。");
        string lockPath=Path.Combine(Root,"configuration.lock");
        if(File.Exists(lockPath)&&(File.GetAttributes(lockPath)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机访问锁文件不能是链接。");
        using var configurationLock=new FileStream(lockPath,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        foreach(string name in new[]{"result.json","authorized_keys","lease","broker.ps1"})
        {
            string path=Path.Combine(Root,name);
            if(!File.Exists(path)||(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0||new FileInfo(path).Length>131072)throw new IOException("本机访问配置文件无效。");
            var fileOwner=new FileInfo(path).GetAccessControl().GetOwner(typeof(SecurityIdentifier));
            if(fileOwner==null||(!fileOwner.Equals(Admins)&&!fileOwner.Equals(SystemSid)))throw new IOException("本机访问配置文件归属无效。");
        }
        string resultPath=Path.Combine(Root,"result.json"),keysPath=Path.Combine(Root,"authorized_keys");
        byte[] oldResult=File.ReadAllBytes(resultPath),oldKeys=File.ReadAllBytes(keysPath);
        using var document=HostBridgeKeySet.ParseMetadata(oldResult);var metadata=document.RootElement;
        if(metadata.GetProperty("Sid").GetString()!=request.Sid||metadata.GetProperty("Nonce").GetString()!=request.LeaseNonce||metadata.GetProperty("Port").GetInt32()!=request.Port||
            !metadata.GetProperty("Ready").GetBoolean()||File.ReadAllText(Path.Combine(Root,"lease")).Trim()!=request.LeaseNonce||
            metadata.GetProperty("BrokerHash").GetString()!=Hash(File.ReadAllText(Path.Combine(Root,"broker.ps1"),Encoding.UTF8))||
            !SameBroker(File.ReadAllText(Path.Combine(Root,"broker.ps1"),Encoding.UTF8),Script("HostBridgeBroker")))throw new IOException("本机访问租约已变化，保留原公钥配置。");
        var keys=HostBridgeKeySet.Parse(Encoding.ASCII.GetString(oldKeys));
        if(!HostBridgeKeySet.Hashes(metadata).ToHashSet(StringComparer.Ordinal).SetEquals(keys.Select(HostBridgeKeySet.Hash)))throw new IOException("本机公钥与授权记录不一致。");
        var next=HostBridgeKeySet.Change(keys,request.PublicKey,request.Operation=="remove-key");
        var updated=JsonNode.Parse(metadata.GetRawText())!.AsObject();updated["Version"]=3;
        updated["PublicKeyHashes"]=new JsonArray(next.Select(k=>(JsonNode?)JsonValue.Create(HostBridgeKeySet.Hash(k))).ToArray());updated["PublicKeyHash"]=HostBridgeKeySet.Hash(next[0]);
        try
        {
            ReplaceFixed("authorized_keys",Encoding.ASCII.GetBytes(string.Join('\n',next)+"\n"));
            ReplaceFixed("result.json",JsonSerializer.SerializeToUtf8Bytes(updated),request.Sid);
        }
        catch{ReplaceFixed("authorized_keys",oldKeys);ReplaceFixed("result.json",oldResult,request.Sid);throw;}
    }
    private static void ReplaceFixed(string name,byte[] content,string? reader=null)
    {
        string path=Path.Combine(Root,name),temporary=Path.Combine(Root,"."+name+"."+Guid.NewGuid().ToString("N"));
        try{File.WriteAllBytes(temporary,content);SecureFile(temporary,reader);File.Move(temporary,path,true);}
        finally{File.Delete(temporary);}
    }
    private static string ReadablePowerShellError(string text)
    {
        int start=text.IndexOf("<Objs ",StringComparison.Ordinal);if(start<0)return text.Trim();
        try
        {
            using var input=new StringReader(text[start..]);
            using var reader=System.Xml.XmlReader.Create(input,new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null});
            var xml=System.Xml.Linq.XDocument.Load(reader);System.Xml.Linq.XNamespace ns="http://schemas.microsoft.com/powershell/2004/04";
            string message=string.Join(Environment.NewLine,xml.Descendants(ns+"S").Where(x=>(string?)x.Attribute("S")=="Error").Select(x=>System.Xml.XmlConvert.DecodeName(x.Value)));
            return message.Length>0?message.Trim():"系统组件执行失败，请检查本机 SSH 配置。";
        }catch(System.Xml.XmlException){return "系统组件执行失败，请检查本机 SSH 配置。";}
    }
    private static void SecureDirectory(string path)
    {
        var acl=new DirectorySecurity();acl.SetAccessRuleProtection(true,false);acl.SetOwner(Admins);
        foreach(var sid in new[]{Admins,SystemSid})acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
        acl.AddAccessRule(new FileSystemAccessRule(Users,FileSystemRights.ReadAndExecute,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));new DirectoryInfo(path).SetAccessControl(acl);
    }
    private static void SecureFile(string path,string? reader=null)
    {
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机 SSH 文件不能是链接。");
        var acl=new FileSecurity();acl.SetAccessRuleProtection(true,false);acl.SetOwner(Admins);
        foreach(var sid in new[]{Admins,SystemSid})acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,AccessControlType.Allow));
        if(reader!=null)acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(reader),FileSystemRights.ReadAndExecute,AccessControlType.Allow));
        new FileInfo(path).SetAccessControl(acl);
    }
    private static void SecureBinaryTree(string path)
    {
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException("本机 SSH 程序目录不能是链接。");
        SecureDirectory(path);
        foreach(string entry in Directory.EnumerateFileSystemEntries(path))
        {
            var attributes=File.GetAttributes(entry);if((attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("本机 SSH 程序不能是链接。");
            if((attributes&FileAttributes.Directory)!=0)SecureBinaryTree(entry);
            else SecureFile(entry,"S-1-5-32-545");
        }
    }
}
