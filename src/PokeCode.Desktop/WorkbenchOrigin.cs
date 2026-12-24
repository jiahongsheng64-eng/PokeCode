using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using System.Windows;

namespace PokeCode.Desktop;

internal static class WorkbenchOrigin
{
    internal const string Host="safe-code.localhost";
    internal const string Base="https://"+Host;
    private const string Migration=Base+"/web/storage-migration.html";
    internal static bool Owns(string address)=>Uri.TryCreate(address,UriKind.Absolute,out var uri)&&uri.Scheme=="https"&&uri.Host==Host&&uri.IsDefaultPort&&uri.UserInfo.Length==0;

    internal static async Task PrepareAsync(CoreWebView2 core,string folder,CancellationToken ct)
    {
        core.SetVirtualHostNameToFolderMapping(Host,folder,CoreWebView2HostResourceAccessKind.DenyCors);
        core.SetVirtualHostNameToFolderMapping("safe-code.local",folder,CoreWebView2HostResourceAccessKind.DenyCors);
        string token=Guid.NewGuid().ToString("N");
        var done=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        WebView2? legacy=null;Window? host=null;
        async void OpenLegacy(object? sender,CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled=true;
            string address=e.Uri;
            if(address!="https://safe-code.local/web/storage-migration.html?token="+token||legacy!=null)return;
            using var deferral=e.GetDeferral();
            try
            {
                legacy=new WebView2{Visibility=Visibility.Hidden};
                host=new Window{Content=legacy,Width=1,Height=1,Opacity=0,ShowActivated=false,ShowInTaskbar=false,WindowStyle=WindowStyle.None};host.Show();
                await legacy.EnsureCoreWebView2Async(core.Environment);
                legacy.CoreWebView2.SetVirtualHostNameToFolderMapping("safe-code.local",folder,CoreWebView2HostResourceAccessKind.DenyCors);
                legacy.CoreWebView2.NavigationStarting+=(_,n)=>{if(n.Uri!=address)n.Cancel=true;};
                e.NewWindow=legacy.CoreWebView2;
            }
            catch{done.TrySetResult(false);}
        }
        void Receive(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
        {
            if(e.Source!=Migration)return;
            try
            {
                using var message=JsonDocument.Parse(e.WebMessageAsJson);var value=message.RootElement;
                if(value.GetProperty("migration").GetString()==token)done.TrySetResult(value.GetProperty("ok").GetBoolean());
            }
            catch(JsonException){}catch(KeyNotFoundException){}catch(InvalidOperationException){}
        }
        void Navigate(object? sender,CoreWebView2NavigationStartingEventArgs e)
        {
            if(e.Uri!=Migration)e.Cancel=true;
        }
        string script=await core.AddScriptToExecuteOnDocumentCreatedAsync("if(location.href==="+JsonSerializer.Serialize(Migration)+")window.__pokeCodeMigrationToken="+JsonSerializer.Serialize(token)+";");
        core.WebMessageReceived+=Receive;core.NavigationStarting+=Navigate;core.NewWindowRequested+=OpenLegacy;
        try
        {
            core.Navigate(Migration);
            if(!await done.Task.WaitAsync(TimeSpan.FromSeconds(120),ct))throw new IOException("本机缓存迁移未完成，旧缓存和草稿仍保留。请重新打开客户端重试。");
        }
        finally
        {
            core.WebMessageReceived-=Receive;core.NavigationStarting-=Navigate;core.NewWindowRequested-=OpenLegacy;
            legacy?.Dispose();host?.Close();
            core.RemoveScriptToExecuteOnDocumentCreated(script);
            core.ClearVirtualHostNameToFolderMapping("safe-code.local");
        }
    }
}
