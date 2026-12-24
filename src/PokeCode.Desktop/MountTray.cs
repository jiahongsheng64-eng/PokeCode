using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using PokeCode.Core;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using Forms=System.Windows.Forms;

namespace PokeCode.Desktop;

internal sealed class MountTray : IDisposable
{
    private readonly Forms.NotifyIcon icon=new();
    private readonly TrayContextMenu menu;
    private readonly Window panel;
    private readonly WebView2 view=new();
    private readonly Uri page=new(Path.Combine(AppContext.BaseDirectory,"Web","web","tray.html"));
    private readonly System.Drawing.Icon appIcon;
    private readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromSeconds(1)};
    private readonly DispatcherTimer dismissTimer=new(){Interval=TimeSpan.FromMilliseconds(100)};
    private readonly Action<MountStatus> publish;
    private readonly Func<MountStatus> read;
    private readonly Func<object> state;
    private readonly Action show,exit;
    private readonly Func<Task> retry;
    private bool exiting,ready,disposed,released;
    private readonly OutputNotificationWindow notification;

    public MountTray(Window owner,Func<MountStatus> read,Action show,Func<Task> retry,Action exit,
        Action<MountStatus> publish,Func<object> state,string dataDirectory,Action openApplication)
    {
        this.read=read;this.publish=publish;this.state=state;this.show=show;this.retry=retry;this.exit=exit;
        bool antigravity=owner is MainWindow workspace&&workspace.Executor=="antigravity";
        string path=Path.Combine(AppContext.BaseDirectory,"Icons",antigravity?"antigravity-shortcut.ico":"claude-shortcut.ico");
        appIcon=File.Exists(path)?new System.Drawing.Icon(path):new System.Drawing.Icon(System.Drawing.SystemIcons.Shield,32,32);
        icon.Icon=appIcon;icon.Text=antigravity?"Antigravity":"Claude Code";icon.Visible=true;
        using var noticeIcon=File.Exists(path)?new System.Drawing.Icon(path,64,64):new System.Drawing.Icon(System.Drawing.SystemIcons.Shield,64,64);
        var notificationIcon=System.Windows.Interop.Imaging.CreateBitmapSourceFromHIcon(noticeIcon.Handle,Int32Rect.Empty,System.Windows.Media.Imaging.BitmapSizeOptions.FromWidthAndHeight(64,64));notificationIcon.Freeze();
        notification=new OutputNotificationWindow(owner,notificationIcon,icon.Text);
        view.CreationProperties=new CoreWebView2CreationProperties{UserDataFolder=Path.Combine(dataDirectory,"WebView")};
        view.DefaultBackgroundColor=System.Drawing.Color.FromArgb(250,251,249);
        view.CoreWebView2InitializationCompleted+=(_,e)=>
        {
            if(!e.IsSuccess)return;
            var core=view.CoreWebView2;
            core.Settings.IsStatusBarEnabled=false;core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreDevToolsEnabled=false;core.Settings.IsZoomControlEnabled=false;
            core.NavigationStarting+=(_,n)=>n.Cancel=!Uri.TryCreate(n.Uri,UriKind.Absolute,out var uri)||uri!=page;
            core.NewWindowRequested+=(_,n)=>n.Handled=true;
            core.WebMessageReceived+=OnMessage;
        };
        view.Source=page;
        panel=new Window{Width=388,Height=220,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,
            ShowInTaskbar=false,Topmost=true,Content=view,UseLayoutRounding=true};
        panel.Deactivated+=(_,_)=>{if(!disposed){released=false;dismissTimer.Start();}};
        dismissTimer.Tick+=(_,_)=>
        {
            if(panel.IsActive||!panel.IsVisible){dismissTimer.Stop();return;}
            if(Forms.Control.MouseButtons!=Forms.MouseButtons.None){released=false;return;}
            if(!released){released=true;return;}
            dismissTimer.Stop();panel.Hide();
        };
        panel.PreviewKeyDown+=(_,e)=>{if(e.Key==Key.Escape)panel.Hide();};
        menu=new TrayContextMenu(owner,icon.Text,()=>{panel.Hide();notification.Dismiss();show();},()=>{panel.Hide();notification.Dismiss();openApplication();},()=>{if(!exiting){panel.Hide();exit();}});
        icon.MouseClick+=(_,e)=>owner.Dispatcher.InvokeAsync(()=>{if(disposed||exiting)return;if(e.Button==Forms.MouseButtons.Left){panel.Hide();notification.Dismiss();show();}else if(e.Button==Forms.MouseButtons.Right){panel.Hide();menu.Open();}});
        timer.Tick+=(_,_)=>{var m=read();publish(m);if(panel.IsVisible)Render();};
        timer.Start();
    }

    private Task Script(string text)=>!disposed&&ready?view.ExecuteScriptAsync(text):Task.CompletedTask;
    private void Render(bool opened=false)=>_=Script("window.trayStatus("+JsonSerializer.Serialize(state(),JsonDefaults.Options)+","+(opened?"true":"false")+")");
    private async void OnMessage(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        if(disposed||!Uri.TryCreate(e.Source,UriKind.Absolute,out var origin)||origin!=page)return;
        using var message=JsonDocument.Parse(e.WebMessageAsJson);
        var data=message.RootElement;
        switch(data.GetProperty("op").GetString())
        {
            case "ready":ready=true;Render(true);break;
            case "home":panel.Hide();show();break;
            case "close":panel.Hide();break;
            case "quit":if(!exiting)exit();break;
            case "reconnect":await retry();break;
            case "size":panel.Height=Math.Clamp(data.GetProperty("height").GetInt32(),120,SystemParameters.WorkArea.Height);Position();break;

        }
    }
    private void Position()
    {
        var area=SystemParameters.WorkArea;
        panel.Left=Math.Max(area.Left,area.Right-panel.Width-12);
        panel.Top=Math.Max(area.Top,area.Bottom-panel.Height-12);
    }
    public void SetExiting(bool value){if(disposed)return;exiting=value;menu.ExitEnabled=!value;icon.Visible=!value;if(value){panel.Hide();notification.Dismiss();}}
    public void Open(){if(disposed||exiting)return;dismissTimer.Stop();Position();panel.Show();panel.Activate();Render(true);}
    public void NotifyOutput(string title,string text,Action? activate=null){if(!disposed&&!exiting)notification.Show(title,text,()=>{panel.Hide();show();activate?.Invoke();});}
    public void SetOutputSound(bool enabled)=>notification.SoundEnabled=enabled;
    public void DismissOutput()=>notification.Dismiss();
    public void Dispose(){disposed=true;timer.Stop();dismissTimer.Stop();notification.Dispose();icon.Visible=false;icon.Dispose();menu.Dispose();appIcon.Dispose();panel.Close();view.Dispose();}
}
