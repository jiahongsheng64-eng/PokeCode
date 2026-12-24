using System.Buffers.Binary;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace PokeCode.Desktop;

internal static class PortDiscovery
{
    internal record Owner(string ProcessName,string Project,string Framework,bool Development,bool SystemService);

    [DllImport("iphlpapi.dll")]
    private static extern uint GetExtendedTcpTable(byte[]? buffer, ref int length, bool sort, int family, int table, uint reserved);

    private static Dictionary<int,int> Listeners()
    {
        var ports=new Dictionary<int,int>();
        int length=0;
        // TCP_TABLE_OWNER_PID_LISTENER, IPv4. Each MIB_TCPROW_OWNER_PID contains six DWORDs.
        byte[]? data=null;
        for(int attempt=0;attempt<4;attempt++){
            var result=GetExtendedTcpTable(data,ref length,false,2,3,0);
            if(result==122){data=new byte[length];continue;}
            if(result!=0||data==null)break;
            int count=BitConverter.ToInt32(data);
            for(int i=0;i<count;i++){
                int offset=4+24*i;
                uint address=BitConverter.ToUInt32(data,offset+4);
                if(address!=0 && address!=0x0100007f)continue;
                int port=BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(offset+8,2));
                if(address!=0||!ports.ContainsKey(port))ports[port]=BitConverter.ToInt32(data,offset+20);
            }
            break;
        }
        return ports;
    }

    private static Owner Describe(int pid)
    {
        if(pid is 0 or 4)return new("System","","",false,true);
        try{
            using var process=Process.GetProcessById(pid);
            string name=process.ProcessName,key=name.ToLowerInvariant();
            bool dev=key is "node" or "python" or "pythonw" or "java" or "javaw" or "dotnet" or "bun" or "deno" or "php" or "ruby" or "uvicorn" or "go";
            bool system=key is "system" or "svchost" or "lsass" or "services" or "spoolsv" or "wininit";
            if(!dev&&!system){
                try{system=process.MainModule?.FileName.StartsWith(Environment.SystemDirectory+@"\",StringComparison.OrdinalIgnoreCase)==true;}
                catch(System.ComponentModel.Win32Exception){}
            }
            return new(name,"","",dev,system);
        }
        catch(Exception ex) when(ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {return new("未知进程","","",false,false);}
    }

    internal static Dictionary<int,Owner> Read()
    {
        var ports=Listeners();
        var owners=ports.Values.Distinct().ToDictionary(id=>id,Describe);
        var dev=owners.Where(p=>p.Value.Development).Select(p=>"ProcessId="+p.Key).ToArray();
        if(dev.Length!=0)try{
            // Read only development processes. Never send command lines or paths to WebView.
            dynamic locator=Activator.CreateInstance(Type.GetTypeFromProgID("WbemScripting.SWbemLocator")!)!;
            dynamic service=locator.ConnectServer(".",@"root\cimv2");
            foreach(dynamic process in service.ExecQuery("SELECT ProcessId,CommandLine FROM Win32_Process WHERE "+string.Join(" OR ",dev))){
                try{
                    int pid=Convert.ToInt32(process.Properties_.Item("ProcessId").Value);
                    string cmd=((string?)process.Properties_.Item("CommandLine").Value??"").Replace('\\','/');
                    if(!owners.TryGetValue(pid,out var owner))continue;
                    var match=Regex.Match(cmd,@"(?i)[a-z]:/([^""]+?)/node_modules/");
                    string project="";
                    if(match.Success){
                        var parts=match.Groups[1].Value.Split('/',StringSplitOptions.RemoveEmptyEntries);
                        project=parts.Reverse().FirstOrDefault(p=>p.ToLowerInvariant() is not ("frontend" or "backend" or "project" or "web" or "src" or "client" or "server" or "apps" or "." or ".."))??"";
                        if(project.Length>80||project.IndexOfAny(Path.GetInvalidFileNameChars())>=0)project="";
                    }
                    string framework=Regex.IsMatch(cmd,@"(?i)/(vite|vite\.js)(/|""|\s|$)")?"Vite":
                        cmd.Contains("/next/dist/",StringComparison.OrdinalIgnoreCase)?"Next.js":"";
                    owners[pid]=owner with{Project=project,Framework=framework};
                }catch(COMException){continue;}
            }
        }catch(Exception){/* Process metadata is optional when WMI is unavailable. */}
        return ports.ToDictionary(p=>p.Key,p=>owners[p.Value]);
    }
}
