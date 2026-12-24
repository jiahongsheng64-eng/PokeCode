using System.IO;
using PokeCode.Core;
using System.Diagnostics;

namespace PokeCode.Desktop;

public sealed class WindowsClients : IDisposable
{
    private readonly List<RdpDesktop> desktops=[];
    private readonly Dictionary<SshSession,RdpDesktop> connectedDesktops=[];
    private readonly SemaphoreSlim desktopLaunch=new(1);
    internal RdpResizePreferences? ResizePreferences { get; set; }
    internal Action<Exception?>? DisplayOperationCompleted { get; set; }
    private bool lightDesktopTheme = true;
    internal void SetDesktopTheme(bool light)
    {
        lightDesktopTheme = light;
        foreach (var desktop in desktops.ToArray())
            if (!desktop.IsDisposed) desktop.ApplyToolbarTheme(light);
    }

    public async Task OpenDesktopAsync(SshSession session,CancellationToken ct,DesktopResolution? resolution=null,string? serverName=null)
    {
        await desktopLaunch.WaitAsync(ct);
        try
        {
            if(connectedDesktops.TryGetValue(session,out var prior)&&!prior.IsDisposed)
            {
                if(prior.WindowState==System.Windows.Forms.FormWindowState.Minimized)prior.WindowState=System.Windows.Forms.FormWindowState.Normal;
                prior.Show();prior.Activate();return;
            }
            var desktop=await LaunchDesktopAsync(session,ct,resolution,serverName);connectedDesktops[session]=desktop;
            desktop.FormClosed+=(_,_)=>connectedDesktops.Remove(session);
        }
        finally{desktopLaunch.Release();}
    }
    private async Task<RdpDesktop> LaunchDesktopAsync(SshSession session,CancellationToken ct,DesktopResolution? resolution=null,string? serverName=null)
    {
        if(session.Server?.DesktopReady!=true)throw new InvalidOperationException("请先安装虚拟桌面。");
        var account=await session.RequestAsync<AccountInfo>("account_info",null,ct);
        var connection=await session.PrepareRemoteDesktopAsync(account.Username,false,ct);
        var window=new RdpDesktop(resolution,ResizePreferences,DisplayOperationCompleted,session.BindDesktopImagePaste(account.Username,connection.Port),serverName,lightDesktopTheme);desktops.Add(window);
        window.FormClosed+=(_,_)=>desktops.Remove(window);
        try{window.Show();window.Connect("127.0.0.1",connection.Port,account.Username,account.Password,resolution);return window;}catch{window.Close();window.Dispose();throw;}
    }
    public object ResizeOpenDesktops(DesktopResolution resolution)
    {
        int updated=0,deferred=0;foreach(var desktop in desktops.ToArray()){if(desktop.IsDisposed)continue;if(desktop.ApplyResolution(resolution))updated++;else deferred++;}
        return new{windows=updated+deferred,dynamicUpdated=updated,deferred};
    }
    internal object ResizeServerDesktop(SshSession session,DesktopResolution resolution)
    {
        if(!connectedDesktops.TryGetValue(session,out var desktop)||desktop.IsDisposed)return new{windows=0,dynamicUpdated=0,deferred=0};
        bool changed=desktop.ApplyResolution(resolution);return new{windows=1,dynamicUpdated=changed?1:0,deferred=changed?0:1};
    }
    public async Task<bool> VerifyDesktopLoginAsync(SshSession session,CancellationToken ct)
    {
        var before=await session.RequestAsync<System.Text.Json.JsonElement>("desktop_login_probe",null,ct);
        long offset=before.GetProperty("offset").GetInt64();
        using var desktop=await LaunchDesktopAsync(session,ct);
        try{for(int i=0;i<30;i++){await Task.Delay(1000,ct);var state=await session.RequestAsync<System.Text.Json.JsonElement>("desktop_login_probe",new{offset},ct);if(state.GetProperty("loggedIn").GetBoolean())return true;}throw new IOException("远程桌面未在 30 秒内完成自动登录。");}
        finally{desktop.Close();}
    }
    public static string OpenCodex()
    {
        try
        {
            Process.Start(new ProcessStartInfo("codex://") { UseShellExecute = true });
            return "已请求打开 Codex 客户端。";
        }
        catch
        {
            string packages = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Packages");
            if (Directory.Exists(Path.Combine(packages, "OpenAI.Codex_2p2nqsd0c76g0")))
            {
                try
                {
                    Process.Start(new ProcessStartInfo("explorer.exe", @"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App") { UseShellExecute = true });
                    return "已请求打开 Codex 客户端。";
                }
                catch { }
            }
            throw new InvalidOperationException("未能打开 Codex，请先安装官方客户端，或从开始菜单启动。");
        }
    }
    public static void OpenUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
            throw new InvalidOperationException("拒绝打开不受支持的地址。");
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }
    public void Dispose()
    {
        foreach(var desktop in desktops.ToArray()){try{desktop.Close();desktop.Dispose();}catch{}}
    }
}
