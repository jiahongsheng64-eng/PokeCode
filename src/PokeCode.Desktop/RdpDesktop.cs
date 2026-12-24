using System.ComponentModel;
using System.Drawing;
using System.Runtime.InteropServices;
using F = System.Windows.Forms;

namespace PokeCode.Desktop;

// Keep authentication in memory and use the existing, host-key-verified SSH tunnel.
internal sealed partial class RdpDesktop : F.Form
{
    private const int FullscreenHotkey = 0x5343;
    private readonly RdpControl control = new();
    private readonly F.Panel viewport = new() { Dock = F.DockStyle.Fill, BackColor = Color.Black };
    private readonly CaptionStrip toolbar = new() { GripStyle = F.ToolStripGripStyle.Hidden, Dock = F.DockStyle.Top, AutoSize = false };
    private readonly F.ToolStripMenuItem fullscreenButton = new("进入全屏");
    private readonly F.ToolStripMenuItem resizeMenu = new("显示模式")
        { DropDown = new F.ToolStripDropDownMenu { ShowImageMargin = false, ShowCheckMargin = false } };
    private readonly F.ToolStripLabel displayStatus = new("正在连接…");
    private readonly F.Timer displayTimer = new() { Interval = 250 };
    private dynamic? client;
    private DesktopResolution currentResolution;
    private DesktopResolution presetResolution;
    private RdpResizeMode resizeMode;
    private readonly RdpResizePreferences? resizePreferences;
    private readonly Action<Exception?>? displayOperationCompleted;
    private bool zoomSupported;
    private bool connectionConfigured;
    private Rectangle windowedBounds;
    private F.FormWindowState windowedState;
    private bool fullscreen;
    private bool hotkeyRegistered;
    private bool connected;
    private bool resizePending;
    private int resizeAttempts;
    private DateTime toolbarVisibleUntil;

    internal RdpDesktop(DesktopResolution? resolution = null, RdpResizePreferences? resizePreferences = null, Action<Exception?>? displayOperationCompleted = null,
        Func<IReadOnlyList<PokeCode.Core.DesktopImagePart>, CancellationToken, Task>? imageSink = null,
        string? serverName = null, bool lightTheme = true)
    {
        this.resizePreferences = resizePreferences;
        this.displayOperationCompleted = displayOperationCompleted;
        resizeMode = resizePreferences?.Read() ?? RdpResizeMode.Original;
        currentResolution = presetResolution = resolution ?? new();
        Text = "PokeCode · 远程桌面";
        AutoScaleMode = F.AutoScaleMode.None;
        StartPosition = F.FormStartPosition.Manual;
        MinimumSize = new Size(480, 320);
        KeyPreview = true;
        fullscreenButton.Click += (_, _) => ApplyDisplayChange(ToggleFullscreen);
        foreach (var (mode, label, description) in new[]
        {
            (RdpResizeMode.Original, "原始大小", "固定远端分辨率，以原始大小显示"),
            (RdpResizeMode.Scale, "等比缩放", "固定远端分辨率，等比适配窗口"),
            (RdpResizeMode.Dynamic, "动态分辨率", "远端分辨率随窗口大小调整")
        })
        {
            var item = new F.ToolStripMenuItem(label) { Tag = mode, ToolTipText = description, AccessibleDescription = description };
            item.Click += (_, _) => ChangeResizeMode(mode);
            resizeMenu.DropDownItems.Add(item);
        }
        ConfigureToolbar(serverName, lightTheme);
        ConfigureImagePaste(imageSink);
        ((ISupportInitialize)control).BeginInit();
        viewport.Controls.Add(control);
        Controls.Add(viewport);
        Controls.Add(toolbar);
        ((ISupportInitialize)control).EndInit();
        ApplyToolbarMetrics();
        ResizeForResolution(currentResolution);
        viewport.SizeChanged += (_, _) => { LayoutViewport(); if (resizeMode == RdpResizeMode.Dynamic) QueueDisplayUpdate(); };
        DpiChanged += (_, _) => { ApplyToolbarMetrics(); LayoutViewport(); if (resizeMode == RdpResizeMode.Dynamic) QueueDisplayUpdate(); };
        HandleCreated += (_, _) => ApplyToolbarMetrics();
        UpdateResizeMenu();
        displayTimer.Tick += (_, _) => UpdateDisplay();
        displayTimer.Start();
    }

    public void Connect(string host, uint port, string username, string password, DesktopResolution? resolution = null)
    {
        client = control.Client;
        client.Server = host;
        client.UserName = username;
        // GFX/H.264 requires 32-bit color; the ActiveX default disables it.
        client.ColorDepth = 32;
        zoomSupported = RdpDisplayScaling.TryEnableZoom((object)client);
        connectionConfigured = true;
        currentResolution = resizeMode == RdpResizeMode.Dynamic ? ViewportResolution() : presetResolution;
        LayoutViewport();
        UpdateResizeMenu();
        client.DesktopWidth = currentResolution.Width;
        client.DesktopHeight = currentResolution.Height;
        dynamic advanced = client.AdvancedSettings7;
        advanced.RDPPort = (int)port;
        advanced.EnableCredSspSupport = false;
        // The outer SSH tunnel authenticates the remote server.
        advanced.AuthenticationLevel = 0;
        advanced.ClearTextPassword = password;
        advanced.SmartSizing = true;
        advanced.RedirectClipboard = true;
        client.Connect();
        ShowResolution();
        QueueDisplayUpdate();
    }

    private DesktopResolution ViewportResolution() => new(
        Math.Clamp(viewport.ClientSize.Width, 200, 8192),
        Math.Clamp(viewport.ClientSize.Height, 200, 8192));

    private void LayoutViewport()
    {
        if (WindowState == F.FormWindowState.Minimized) return;
        control.Bounds = resizeMode == RdpResizeMode.Dynamic
            ? viewport.ClientRectangle
            : RdpDisplayScaling.Fit(viewport.ClientSize, currentResolution, resizeMode == RdpResizeMode.Scale && zoomSupported);
    }

    private void ChangeResizeMode(RdpResizeMode selected)
    {
        if (resizeMode == selected) return;
        try { resizePreferences?.Save(selected); }
        catch (Exception error) when (error is System.IO.IOException or UnauthorizedAccessException)
        {
            displayOperationCompleted?.Invoke(error);
            F.MessageBox.Show(this, "无法保存显示模式，请检查本机应用数据目录。", Text);
            return;
        }
        ApplyDisplayChange(() =>
        {
            var previous = resizeMode;
            resizeMode = selected;
            UpdateResizeMenu();
            LayoutViewport();
            if (selected == RdpResizeMode.Dynamic || previous == RdpResizeMode.Dynamic)
                QueueDisplayUpdate();
            else
                ShowResolution();
        });
    }

    private void ApplyDisplayChange(Action change)
    {
        Exception? failure = null;
        try { change(); }
        catch (Exception error) { failure = error; throw; }
        finally { displayOperationCompleted?.Invoke(failure); }
    }

    private void ShowResolution()
    {
        if (resizeMode == RdpResizeMode.Scale && connectionConfigured && !zoomSupported)
            SetDisplayStatus("当前组件仅支持缩小");
        else
            SetDisplayStatus($"{currentResolution.Width} × {currentResolution.Height}", resolution: true);
    }

    private void UpdateResizeMenu()
    {
        foreach (F.ToolStripMenuItem item in resizeMenu.DropDownItems)
        {
            var mode = (RdpResizeMode)item.Tag!;
            item.Checked = mode == resizeMode;
            item.Enabled = mode != RdpResizeMode.Scale || !connectionConfigured || zoomSupported;
        }
        resizeMenu.ToolTipText = resizeMenu.DropDownItems.OfType<F.ToolStripMenuItem>().First(item => item.Checked).ToolTipText;
    }

    private void QueueDisplayUpdate()
    {
        resizePending = true;
        resizeAttempts = 0;
    }

    private void UpdateDisplay()
    {
        if (IsDisposed || WindowState == F.FormWindowState.Minimized) return;
        if (fullscreen)
        {
            var point = PointToClient(F.Cursor.Position);
            bool atTop = ClientRectangle.Contains(point) && point.Y <= UiPixels(5) && point.X >= ClientSize.Width - UiPixels(160);
            if (atTop || controlMenu.DropDown.Visible || resizeMenu.DropDown.Visible || (toolbar.Visible && toolbar.Bounds.Contains(point)))
                toolbarVisibleUntil = DateTime.UtcNow.AddSeconds(2);
            bool visible = DateTime.UtcNow < toolbarVisibleUntil;
            if (toolbar.Visible != visible)
            {
                toolbar.Visible = visible;
                if (visible) toolbar.BringToFront();
            }
        }
        if (client is null) return;
        try
        {
            bool nowConnected = client.Connected == 1;
            if (nowConnected != connected) ClipboardConnectionChanged(nowConnected);
            if (nowConnected && !connected) QueueDisplayUpdate();
            connected = nowConnected;
            if (connected && imageShortcut.Checked && !imageHotkeyRegistered) UpdateImageHotkey();
            if (!connected || !resizePending || resizeAttempts >= 20) return;
            resizeAttempts++;
            SynchronizeDisplay();
        }
        catch (COMException) { }
        catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { }
    }

    private bool SynchronizeDisplay()
    {
        if (client is null || WindowState == F.FormWindowState.Minimized) return false;
        var size = resizeMode == RdpResizeMode.Dynamic ? ViewportResolution() : presetResolution;
        try
        {
            if (client.Connected != 1) return false;
            if (size != currentResolution)
            {
                uint physicalWidth = (uint)Math.Max(10, Math.Round(size.Width * 25.4 / Math.Max(96, DeviceDpi)));
                uint physicalHeight = (uint)Math.Max(10, Math.Round(size.Height * 25.4 / Math.Max(96, DeviceDpi)));
                client.UpdateSessionDisplaySettings((uint)size.Width, (uint)size.Height,
                    physicalWidth, physicalHeight, 0u, 100u, 100u);
                currentResolution = size;
                LayoutViewport();
            }
            resizePending = false;
            ShowResolution();
            return true;
        }
        catch (COMException) { SetDisplayStatus("分辨率调整未完成"); }
        catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { SetDisplayStatus("服务器不支持自动调整"); }
        return false;
    }

    internal void ToggleFullscreen()
    {
        if (fullscreen) ExitFullscreen();
        else
        {
            var screen = F.Screen.FromControl(this).Bounds;
            windowedState = WindowState;
            windowedBounds = WindowState == F.FormWindowState.Normal ? Bounds : RestoreBounds;
            SuspendLayout();
            fullscreen = true;
            WindowState = F.FormWindowState.Normal;
            FormBorderStyle = F.FormBorderStyle.None;
            toolbar.Dock = F.DockStyle.None;
            Bounds = screen;
            UpdateFullscreenToolbar();
            toolbarVisibleUntil = DateTime.UtcNow.AddSeconds(3);
            toolbar.Visible = true;
            TopMost = true;
            ResumeLayout(true);
            toolbar.BringToFront();
            QueueDisplayUpdate();
        }
    }

    private void ExitFullscreen()
    {
        if (!fullscreen) return;
        SuspendLayout();
        fullscreen = false;
        TopMost = false;
        FormBorderStyle = F.FormBorderStyle.Sizable;
        toolbar.Dock = F.DockStyle.Top;
        toolbar.Visible = true;
        // Docked controls are laid out in reverse z-order. Undo the overlay's BringToFront.
        toolbar.SendToBack();
        UpdateFullscreenToolbar();
        Bounds = windowedBounds;
        WindowState = windowedState;
        ResumeLayout(true);
        QueueDisplayUpdate();
    }

    internal void ResizeForResolution(DesktopResolution resolution)
    {
        ExitFullscreen();
        var area = F.Screen.FromPoint(Visible ? new Point(Left + Width / 2, Top + Height / 2) : F.Cursor.Position).WorkingArea;
        var frame = SizeFromClientSize(Size.Empty);
        int availableWidth = Math.Max(1, area.Width - frame.Width - 24);
        int availableHeight = Math.Max(1, area.Height - frame.Height - TitleBarHeight - 24);
        double scale = Math.Min(1, Math.Min((double)availableWidth / resolution.Width, (double)availableHeight / resolution.Height));
        WindowState = F.FormWindowState.Normal;
        ClientSize = new Size(Math.Max(1, (int)Math.Floor(resolution.Width * scale)),
            Math.Max(1, (int)Math.Floor(resolution.Height * scale)) + TitleBarHeight);
        Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
        QueueDisplayUpdate();
    }

    internal bool ApplyResolution(DesktopResolution resolution)
    {
        presetResolution = resolution;
        ResizeForResolution(resolution);
        return SynchronizeDisplay();
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        UpdateImageHotkey();
        if (!hotkeyRegistered) hotkeyRegistered = RegisterHotKey(Handle, FullscreenHotkey, 0x4003, 0x0D);
        if (fullscreen) TopMost = true;
    }

    protected override void OnDeactivate(EventArgs e)
    {
        imageFocusEpoch++;
        ReleaseImageHotkey();
        if (hotkeyRegistered) { UnregisterHotKey(Handle, FullscreenHotkey); hotkeyRegistered = false; }
        if (fullscreen) TopMost = false;
        base.OnDeactivate(e);
    }

    protected override void WndProc(ref F.Message message)
    {
        if (message.Msg == 0x0312 && message.WParam.ToInt32() == ImageHotkey)
        { if (imageHotkeyRegistered && control.ContainsFocus) _ = PasteImageAsync(false); return; }
        if (message.Msg == 0x0312 && message.WParam.ToInt32() == FullscreenHotkey)
        { ApplyDisplayChange(ToggleFullscreen); return; }
        base.WndProc(ref message);
        if (!fullscreen && message.Msg == 0x84 && message.Result == 1 && toolbar is { IsHandleCreated: true }) // WM_NCHITTEST
        {
            var point = PointToClient(ScreenPoint(message.LParam));
            if (toolbar.Bounds.Contains(point) && toolbar.IsDragArea(new Point(point.X - toolbar.Left, point.Y - toolbar.Top)))
                message.Result = 2; // HTCAPTION lets Windows handle drag, double-click and snap.
        }
    }

    protected override F.CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            // Keep the sizing frame and window controls in the system menu. The
            // client draws the single caption row, so Windows needn't paint a caption.
            parameters.Style &= ~0x00C00000; // WS_CAPTION
            return parameters;
        }
    }

    protected override void OnFormClosing(F.FormClosingEventArgs e)
    {
        StopImagePaste();
        displayTimer.Stop();
        if (hotkeyRegistered) { UnregisterHotKey(Handle, FullscreenHotkey); hotkeyRegistered = false; }
        try { if (client is not null) client.Disconnect(); } catch (COMException) { }
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            StopImagePaste();
            if (hotkeyRegistered && IsHandleCreated) UnregisterHotKey(Handle, FullscreenHotkey);
            hotkeyRegistered = false;
            displayTimer.Dispose();
            DisposeToolbarResources();
        }
        base.Dispose(disposing);
    }

    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr handle, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr handle, int id);

    private sealed class RdpControl : F.AxHost
    {
        public RdpControl() : base("A0C63C30-F08D-4AB4-907C-34905D770C7D") { }
        public object Client => GetOcx() ?? throw new InvalidOperationException("无法创建 Windows 远程桌面组件。");
    }
}
