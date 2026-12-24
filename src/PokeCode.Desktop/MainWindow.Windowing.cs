using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace PokeCode.Desktop;

public sealed partial class MainWindow
{
    private Border? windowSurface;
    private bool waitingForFirstFrame;
    private Point preparedWindowPosition;
    internal bool PreparingFirstFrame=>waitingForFirstFrame;
    internal void ShowPreparedWindow()
    {
        waitingForFirstFrame=true;
        var work=SystemParameters.WorkArea;
        preparedWindowPosition=new Point(work.Left+Math.Max(0,(work.Width-Width)/2),work.Top+Math.Max(0,(work.Height-Height)/2));
        // HWND-hosted WebView must initialize visibly; hide preparation spatially,
        // since Hidden/Opacity can leave its native child window permanently blank.
        browser.Visibility=Visibility.Visible;ShowInTaskbar=false;ShowActivated=false;
        WindowStartupLocation=WindowStartupLocation.Manual;
        Left=SystemParameters.VirtualScreenLeft-Width-64;Top=SystemParameters.VirtualScreenTop;Show();
    }
    private void RevealPreparedWindow()
    {
        if(!waitingForFirstFrame)return;
        waitingForFirstFrame=false;Left=preparedWindowPosition.X;Top=preparedWindowPosition.Y;
        ShowInTaskbar=true;ShowActivated=true;Show();Activate();QueueWindowFit();
    }
    private Task? preparingVisibleFrame;
    private Task RevealRenderedWindowAsync()=>preparingVisibleFrame??=RenderAndRevealAsync();
    private async Task RenderAndRevealAsync()
    {
        if(!waitingForFirstFrame||lifetime.IsCancellationRequested)return;
        await SyncWindowSurfaceThemeAsync();
        // Render in the prepared native child window before moving it onscreen.
        using var frame=new System.IO.MemoryStream();
        await browser.CoreWebView2.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,frame).WaitAsync(TimeSpan.FromSeconds(3),lifetime.Token);
        if(!lifetime.IsCancellationRequested&&!exitInProgress)RevealPreparedWindow();
    }
    private WindowState sizingState=WindowState.Normal;
    private int windowThemeRevision;
    private bool nativeSizeMove,fitAfterMove,fitQueued,fitReposition,fitAfterMoveReposition;
    [StructLayout(LayoutKind.Sequential)]private struct FrameRect{public int Left,Top,Right,Bottom;}
    [StructLayout(LayoutKind.Sequential)]private struct FramePoint{public int X,Y;}
    [StructLayout(LayoutKind.Sequential)]private struct FrameMonitor{public int Size;public FrameRect Monitor,Work;public uint Flags;}
    [DllImport("user32.dll")]private static extern bool GetCursorPos(out FramePoint point);
    [DllImport("user32.dll")]private static extern bool GetWindowRect(nint window,out FrameRect rect);
    [DllImport("user32.dll")]private static extern uint GetDpiForWindow(nint window);
    [DllImport("user32.dll")]private static extern nint MonitorFromWindow(nint window,uint flags);
    [DllImport("user32.dll")]private static extern bool GetMonitorInfo(nint monitor,ref FrameMonitor info);
    [DllImport("user32.dll")]private static extern bool SetWindowPos(nint window,nint after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")]private static extern nint GetSystemMenu(nint window,bool reset);
    [DllImport("user32.dll")]private static extern uint TrackPopupMenuEx(nint menu,uint flags,int x,int y,nint window,nint parameters);
    [DllImport("user32.dll")]private static extern bool PostMessage(nint window,uint message,nint w,nint l);
    private nint MainHandle=>new WindowInteropHelper(this).Handle;

    private string WindowThemeFile=>System.IO.Path.Combine(dataDirectory,"window-theme.txt");
    private bool ReadSavedWindowTheme(){try{return System.IO.File.ReadAllText(WindowThemeFile).Trim()=="light";}catch{return false;}}
    private void SaveWindowTheme(bool light){try{System.IO.Directory.CreateDirectory(dataDirectory);System.IO.File.WriteAllText(WindowThemeFile,light?"light":"dark");}catch{}}
    private void ConfigureWindowSizing()
    {
        if(IsAcceptance){Content=browser;return;}
        windowSurface=new Border{Child=browser,BorderThickness=new Thickness(6,6,0,0),Padding=new Thickness(0,0,6,6)};
        SetWindowSurfaceTheme(ReadSavedWindowTheme(),persist:false);
        Content=windowSurface;
        SourceInitialized+=(_,_)=>
        {
            HwndSource.FromHwnd(MainHandle)?.AddHook(WindowSizingHook);
            RefreshWindowSizing();QueueWindowFit();
        };
        StateChanged+=(_,_)=>
        {
            var previous=sizingState;sizingState=WindowState;
            RefreshWindowSizing();PublishWindowState();
            if(WindowState==WindowState.Normal&&previous!=WindowState.Normal)QueueWindowFit();
        };
    }
    private void SetWindowSurfaceTheme(bool light,bool persist=true)
    {
        if(IsAcceptance)return;
        clients.SetDesktopTheme(light);
        if(persist)SaveWindowTheme(light);
        var color=light?Color.FromRgb(250,250,248):Color.FromRgb(22,22,22);
        Background=new SolidColorBrush(color);
        browser.DefaultBackgroundColor=System.Drawing.Color.FromArgb(color.R,color.G,color.B);
        if(windowSurface!=null){var frame=new SolidColorBrush(light?Color.FromRgb(242,242,239):Color.FromRgb(17,17,17));windowSurface.Background=frame;windowSurface.BorderBrush=frame;}
    }
    private async Task SyncWindowSurfaceThemeAsync(bool? fallback=null)
    {
        if(IsAcceptance)return;
        int revision=++windowThemeRevision;
        try
        {
            if(browser.CoreWebView2==null)return;
            string result=await browser.CoreWebView2.ExecuteScriptAsync("(()=>{const s=getComputedStyle(document.body);return{light:document.body.classList.contains('wb-light'),background:s.getPropertyValue('--wb-bg').trim(),sidebar:s.getPropertyValue('--wb-sidebar').trim()};})()");
            if(revision!=windowThemeRevision)return;
            using var data=System.Text.Json.JsonDocument.Parse(result);var value=data.RootElement;
            if(value.ValueKind!=System.Text.Json.JsonValueKind.Object)return;
            bool light=value.GetProperty("light").GetBoolean();
            string main=value.GetProperty("background").GetString()??"",side=value.GetProperty("sidebar").GetString()??"";
            bool Valid(string color)=>System.Text.RegularExpressions.Regex.IsMatch(color,@"\A#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})\z");
            SetWindowSurfaceTheme(Valid(main)?light:fallback??light);
            if(Valid(main))
            {
                var color=(Color)ColorConverter.ConvertFromString(main);Background=new SolidColorBrush(color);
                browser.DefaultBackgroundColor=System.Drawing.Color.FromArgb(color.R,color.G,color.B);
            }
            if(Valid(side)&&windowSurface!=null){var frame=new SolidColorBrush((Color)ColorConverter.ConvertFromString(side));windowSurface.Background=frame;windowSurface.BorderBrush=frame;}
        }
        catch(Exception error)when(error is InvalidOperationException or System.Text.Json.JsonException){}
    }
    private bool TryMonitorWork(out WindowPixelBounds work)
    {
        var info=new FrameMonitor{Size=Marshal.SizeOf<FrameMonitor>()};
        if(MainHandle!=0&&GetMonitorInfo(MonitorFromWindow(MainHandle,2),ref info))
        {work=new(info.Work.Left,info.Work.Top,info.Work.Right-info.Work.Left,info.Work.Bottom-info.Work.Top);return work.Width>0&&work.Height>0;}
        work=default;return false;
    }
    private void RefreshWindowSizing()
    {
        if(IsAcceptance)return;
        bool hasWork=TryMonitorWork(out var work);
        if(windowSurface!=null)
        {
            bool maximized=WindowState==WindowState.Maximized;
            windowSurface.BorderThickness=maximized?new Thickness(0):new Thickness(6,6,0,0);
            var padding=maximized?new Thickness(0):new Thickness(0,0,6,6);
            if(maximized&&hasWork&&GetWindowRect(MainHandle,out var rect))
            {
                double scale=Math.Max(1,GetDpiForWindow(MainHandle))/96d;
                padding=new Thickness(Math.Max(0,work.Left-rect.Left)/scale,Math.Max(0,work.Top-rect.Top)/scale,
                    Math.Max(0,rect.Right-work.Left-work.Width)/scale,Math.Max(0,rect.Bottom-work.Top-work.Height)/scale);
            }
            windowSurface.Padding=padding;
        }
        if(hasWork)
        {
            var minimum=WindowSizingRules.Minimum(work,GetDpiForWindow(MainHandle));
            MinWidth=minimum.Width;MinHeight=minimum.Height;
        }
    }
    private nint WindowSizingHook(nint hwnd,int message,nint w,nint l,ref bool handled)
    {
        if(message==0x231)nativeSizeMove=true;
        if(message==0x5&&w==(nint)2)Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(RefreshWindowSizing));
        if(message==0x232){nativeSizeMove=false;if(fitAfterMove){var reposition=fitAfterMoveReposition;fitAfterMove=fitAfterMoveReposition=false;QueueWindowFit(reposition);}}
        if(message==0x2e0){Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(()=>{RefreshWindowSizing();QueueWindowFit(false);}));}
        return 0;
    }
    private void QueueWindowFit(bool reposition=true)
    {
        if(IsAcceptance||waitingForFirstFrame||WindowState!=WindowState.Normal)return;
        if(nativeSizeMove){fitAfterMove=true;fitAfterMoveReposition|=reposition;return;}
        fitReposition|=reposition;
        if(fitQueued)return;fitQueued=true;
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(()=>
        {
            fitQueued=false;var repositionNow=fitReposition;fitReposition=false;
            if(nativeSizeMove){fitAfterMove=true;fitAfterMoveReposition|=repositionNow;return;}
            if(WindowState!=WindowState.Normal||!TryMonitorWork(out var work)||!GetWindowRect(MainHandle,out var rect))return;
            RefreshWindowSizing();var original=new WindowPixelBounds(rect.Left,rect.Top,rect.Right-rect.Left,rect.Bottom-rect.Top);var fitted=WindowSizingRules.Fit(original,work);
            if(!repositionNow&&original.Width==fitted.Width&&original.Height==fitted.Height)return;
            if(fitted!=original)SetWindowPos(MainHandle,0,fitted.Left,fitted.Top,fitted.Width,fitted.Height,0x14);
        }));
    }
    private object MainWindowState()=>new{maximized=WindowState==WindowState.Maximized,minimized=WindowState==WindowState.Minimized};
    private void PublishWindowState()
    {
        if(browser.CoreWebView2==null||lifetime.IsCancellationRequested)return;
        _=browser.CoreWebView2.ExecuteScriptAsync("window.pokeCodeWindowStateChanged?.("+System.Text.Json.JsonSerializer.Serialize(MainWindowState())+")");
    }
    private void BeginNativeWindowDrag()
    {
        if(!GetCursorPos(out var point))return;
        ReleaseCapture();SendMessage(MainHandle,0xa1,(nint)2,WindowSizingRules.PointParameter(point.X,point.Y));
    }
    private void OpenNativeWindowMenu()
    {
        var menu=GetSystemMenu(MainHandle,false);if(menu==0||!GetWindowRect(MainHandle,out var rect))return;
        double scale=Math.Max(1,GetDpiForWindow(MainHandle)/96d);
        var command=TrackPopupMenuEx(menu,0x102,rect.Left+(int)Math.Round(8*scale),rect.Top+(int)Math.Round(34*scale),MainHandle,0);
        if(command!=0)PostMessage(MainHandle,0x112,(nint)command,0);
    }
}
