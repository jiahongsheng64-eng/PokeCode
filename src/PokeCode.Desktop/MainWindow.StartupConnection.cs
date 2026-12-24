namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private bool startupConnectionStarted;
    private Task? startupConnectionTask;

    private void StartEarlyStartupConnection()
    {
        if(IsAcceptance||startupConnectionStarted)return;
        try
        {
            var profiles=ServerProfiles.Load();var startup=StartupSettings.Read(profiles);
            if(startup.ResolveDefault(profiles)==null)return;
            startupConnectionStarted=true;
            PrepareStartupServers();
            WarmSavedServers();
        }
        catch(Exception error){personalState="error";personalMessage=error.Message;QueueLog("connection",error.Message);}
    }
    private void RestoreStartupConnection()
    {
        if(IsAcceptance)return;
        startupConnectionTask=RestoreStartupConnectionAsync();
    }
    private async Task RestoreStartupConnectionAsync()
    {
        try
        {
            if(!startupConnectionStarted)
            {
                var profiles=ServerProfiles.Load();var startup=StartupSettings.Read(profiles);
                string? selected=startup.ResolveDefault(profiles);if(selected==null)return;
                if(browser.CoreWebView2==null||await browser.CoreWebView2.ExecuteScriptAsync("Boolean(window.pokeCodeNativeReady && window.pokeCodeWorkbench)")!="true")
                    return;
                startupConnectionStarted=true;
                PrepareStartupServers();
                WarmSavedServers();
            }
        }
        catch(OperationCanceledException){personalState="disconnected";personalMessage="连接已取消，可从账号面板重试。";}
        catch(Exception error){personalState="error";personalMessage=error.Message;QueueLog("connection",error.Message);}
        finally
        {
            try
            {
                if(!lifetime.IsCancellationRequested&&browser.CoreWebView2!=null)
                    await browser.CoreWebView2.ExecuteScriptAsync("void window.pokeCodeWorkbench?.refresh();");
            }
            catch(Exception error)when(error is InvalidOperationException or OperationCanceledException){}
        }
    }
    private void PrepareStartupServers()
    {
        var profiles=ServerProfiles.Load();var startup=StartupSettings.Read(profiles);
        if(startup.ResolveDefault(profiles) is not {} selected)return;
        CaptureDisplayedServer();ServerProfiles.Activate(selected);DisplayServer(GetServerRuntime(selected));
        foreach(string id in startup.Targets(profiles))GetServerRuntime(id).AutoRestore=true;
    }
}
