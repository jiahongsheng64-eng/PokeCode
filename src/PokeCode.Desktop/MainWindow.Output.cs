using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32;
using PokeCode.Core;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private string OutputCheckpointDirectory=>Path.GetFullPath(Environment.GetEnvironmentVariable("SAFECODE_CHECKPOINT_DIRECTORY")??Path.Combine(AppContext.BaseDirectory,"Data","Checkpoints"));
    private JsonElement OutputContext(JsonElement args)
    {
        var value=JsonNode.Parse(args.GetRawText())!.AsObject();
        value["clientCheckpointRoot"]=OutputCheckpointDirectory;
        return JsonSerializer.SerializeToElement(value,JsonDefaults.Options);
    }
    private Task? outputWatchTask;
    private Task? legacyOutputWatchTask;
    private bool? outputNotifications;
    private bool outputSound=true;
    private readonly OutputNotificationTracker outputNotices=new();

    private object OutputPreferences(JsonElement args)
    {
        string path=Path.Combine(dataDirectory,"output-preferences.json");
        if(outputNotifications==null)
        {
            try{var saved=JsonSerializer.Deserialize<Dictionary<string,bool>>(File.ReadAllText(path));outputNotifications=saved?.GetValueOrDefault("notifications",true)??true;outputSound=saved?.GetValueOrDefault("sound",true)??true;}
            catch(Exception error)when(error is IOException or JsonException or UnauthorizedAccessException){outputNotifications=true;}
        }
        bool notifications=outputNotifications.Value,sound=outputSound,changed=false;
        if(args.ValueKind==JsonValueKind.Object)
        {
            if(args.TryGetProperty("notifications",out var setting)&&setting.ValueKind is JsonValueKind.True or JsonValueKind.False){notifications=setting.GetBoolean();changed=true;}
            if(args.TryGetProperty("sound",out setting)&&setting.ValueKind is JsonValueKind.True or JsonValueKind.False){sound=setting.GetBoolean();changed=true;}
        }
        if(changed)
        {
            string temporary=path+".tmp";
            try{File.WriteAllText(temporary,JsonSerializer.Serialize(new{notifications,sound}));File.Move(temporary,path,true);}
            finally{try{File.Delete(temporary);}catch(IOException){}catch(UnauthorizedAccessException){}}
            bool dismiss=outputNotifications==true&&!notifications;
            outputNotifications=notifications;outputSound=sound;
            if(dismiss)mountTray?.DismissOutput();
        }
        mountTray?.SetOutputSound(outputSound);
        var value=new{notifications=outputNotifications.Value,sound=outputSound,soundSupported=true,checkpointDirectory=OutputCheckpointDirectory};
        if(changed&&browser.CoreWebView2!=null)_=browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeWorkbench?.outputPreferences("+JsonSerializer.Serialize(value,JsonDefaults.Options)+")");
        return value;
    }

    private object SaveOutput(JsonElement args)
    {
        string name=args.TryGetProperty("name",out var value)?value.GetString()??"输出.txt":"输出.txt";
        name=Path.GetFileName(name.Replace('\\','/'));
        foreach(char invalid in Path.GetInvalidFileNameChars())name=name.Replace(invalid,'_');
        if(string.IsNullOrWhiteSpace(name))name="输出.txt";
        byte[] content;
        if(args.TryGetProperty("data",out var binary))
        {
            string encoded=binary.GetString()??"";
            if(encoded.Length>32*1024*1024)throw new InvalidOperationException("文件超过本次保存限制。");
            try{content=Convert.FromBase64String(encoded);}catch(FormatException){throw new InvalidOperationException("文件内容无效。");}
        }
        else
        {
            string text=args.TryGetProperty("text",out var plain)?plain.GetString()??"":"";
            if(Encoding.UTF8.GetByteCount(text)>24*1024*1024)throw new InvalidOperationException("文本超过本次保存限制。");
            content=new UTF8Encoding(false).GetBytes(text);
        }
        var picker=new SaveFileDialog{Title="保存输出",FileName=name,InitialDirectory=Environment.GetEnvironmentVariable("SAFECODE_OUTPUT_DIRECTORY")??AppContext.BaseDirectory,OverwritePrompt=true,AddExtension=true,Filter="所有文件|*.*"};
        if(picker.ShowDialog(this)!=true)return new{saved=false};
        File.WriteAllBytes(picker.FileName,content);
        return new{saved=true,path=picker.FileName,size=content.Length};
    }

    private void EnsureOutputWatch()
    {
        if(outputWatchTask is {IsCompleted:false}||IsAcceptance)return;
        OutputPreferences(JsonSerializer.SerializeToElement(new{}));
        outputWatchTask=Task.Run(async()=>
        {
            while(!lifetime.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(5),lifetime.Token);
                    await Dispatcher.InvokeAsync(()=>{
                        if(exitInProgress||stoppingServers)return;
                        CaptureDisplayedServer();
                        WarmSavedServers();
                        foreach(var value in serverRuntimes.Values.ToArray())
                        {
                            if(value.Removed||!value.TransportConnected||value.Access?.Running!=true||value.WatchTask is {IsCompleted:false})continue;
                            value.WatchTask=PollServerOutputAsync(value);
                        }
                        if(displayedServer==null&&keyAccess?.Running==true&&session?.IsConnected==true&&ServerProfiles.Current is {} profile&&legacyOutputWatchTask is not {IsCompleted:false})
                            legacyOutputWatchTask=PollLegacyOutputAsync(profile.Id,keyAccess,serverEpoch);
                    });
                }
                catch(OperationCanceledException)when(lifetime.IsCancellationRequested){break;}
            }
        });
    }
    private async Task PollLegacyOutputAsync(string id,DesktopKeyAccess access,long epoch)
    {
        try
        {
            using var budget=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);budget.CancelAfter(TimeSpan.FromSeconds(40));
            var value=await access.WorkbenchAsync("watch",JsonSerializer.SerializeToElement(new{}),budget.Token);
            if(displayedServer!=null||epoch!=serverEpoch||!ReferenceEquals(access,keyAccess)||lifetime.IsCancellationRequested)return;
            await DeliverServerOutputAsync(id,value,outputNotices);
        }
        catch(Exception error)when(error is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or OperationCanceledException or JsonException){}
    }
    private async Task PollServerOutputAsync(ServerRuntime owner)
    {
        var access=owner.Access;int generation=owner.Generation;
        if(access==null)return;
        try
        {
            using var budget=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);budget.CancelAfter(TimeSpan.FromSeconds(40));
            var value=await access.WorkbenchAsync("watch",JsonSerializer.SerializeToElement(new{}),budget.Token);
            if(owner.Removed||generation!=owner.Generation||!ReferenceEquals(owner.Access,access)||lifetime.IsCancellationRequested)return;
            owner.WatchFailures=0;
            await DeliverServerOutputAsync(owner.Id,value,owner.Notifications);
        }
        catch(Exception error)when(error is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or OperationCanceledException or JsonException)
        {
            if(owner.Removed||generation!=owner.Generation||!ReferenceEquals(owner.Access,access)||lifetime.IsCancellationRequested)return;
            ConnectionJournal.Write(Executor,owner.Id,"watch_failed",DiagnosticTrace.ErrorKind(error));
            owner.WatchFailures++;
            // A live SSH socket alone does not prove its forwarded API is healthy.
            // Require two consecutive failures (or a dropped SSH socket) before bouncing the UI
            // into reconnecting, without stopping a model task or replaying its submission.
            if((!owner.TransportConnected||owner.WatchFailures>=2)&&ConnectionErrors.CanRetry(error)&&!owner.Busy&&!owner.ManuallyDisconnected&&owner.State!="reconnecting")
            {
                owner.State="reconnecting";owner.Retryable=true;
                owner.RetryAfter=Environment.TickCount64+5000;
                owner.Message="模型连接暂时中断，正在恢复原会话…";PublishRuntime(owner);
            }
        }
    }
    private async Task DeliverServerOutputAsync(string id,JsonElement value,OutputNotificationTracker tracker)
    {
        if(exitInProgress||stoppingServers)return;
        foreach(var notice in tracker.Observe(id,value))
        {
            if(outputNotifications!=true||System.Windows.Application.Current.Windows.OfType<System.Windows.Window>().Any(w=>w.IsActive&&w.IsVisible&&w.WindowState!=System.Windows.WindowState.Minimized))continue;
            mountTray?.NotifyOutput(notice.Title,notice.Context,()=>{
                if(browser.CoreWebView2!=null)_=browser.CoreWebView2.ExecuteScriptAsync("void window.pokeCodeWorkbench?.openNotification("+JsonSerializer.Serialize(new{thread=notice.Thread,serverId=id},JsonDefaults.Options)+")");
            });
        }
        if(browser.CoreWebView2!=null)
        {
            var packet=JsonNode.Parse(value.GetRawText())!.AsObject();packet["serverId"]=id;
            await browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeWorkbench?.background("+packet.ToJsonString()+")");
        }
    }
}
