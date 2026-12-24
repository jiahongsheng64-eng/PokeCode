using System.Drawing;
using System.Drawing.Drawing2D;
using F = System.Windows.Forms;

namespace PokeCode.Desktop;

internal sealed partial class RdpDesktop
{
    private readonly F.ToolStripLabel serverLabel = new();
    private readonly F.ToolStripButton minimizeButton = new("最小化");
    private readonly F.ToolStripButton maximizeButton = new("最大化");
    private readonly F.ToolStripButton closeButton = new("关闭远程桌面");
    private readonly F.ToolStripMenuItem disconnectButton = new("断开连接");
    private readonly F.ToolStripMenuItem minimizeFullscreen = new("最小化窗口");
    private readonly F.ToolStripDropDownButton controlMenu = new("控制") { AccessibleName = "远程桌面控制" };
    private readonly F.ToolTip clipboardFeedback = new();
    private readonly Font toolbarFont = new("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
    private readonly Font menuFont = new("Microsoft YaHei UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
    private readonly Font resolutionFont = new("Consolas", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
    private ToolbarPalette toolbarPalette = ToolbarPalette.For(light: true);
    private string resolutionText = "正在连接…";
    private bool hasResolution;

    private void ConfigureToolbar(string? serverName, bool light)
    {
        string name = string.IsNullOrWhiteSpace(serverName) ? "远程桌面" : serverName.Trim();
        // Display a short name while keeping the complete name available to assistive technology.
        var text = new System.Globalization.StringInfo(name);
        serverLabel.Text = text.LengthInTextElements > 12 ? text.SubstringByTextElements(0, 12) + "…" : name;
        serverLabel.AccessibleName = name;
        serverLabel.ToolTipText = name;
        serverLabel.Font = toolbarFont;
        serverLabel.Overflow = F.ToolStripItemOverflow.Never;
        minimizeButton.Click += (_, _) => WindowState = F.FormWindowState.Minimized;
        minimizeFullscreen.Click += (_, _) => WindowState = F.FormWindowState.Minimized;
        maximizeButton.Click += (_, _) => WindowState = WindowState == F.FormWindowState.Maximized ? F.FormWindowState.Normal : F.FormWindowState.Maximized;
        closeButton.Click += (_, _) => Close();
        disconnectButton.Click += (_, _) => Close();
        controlMenu.DropDown = new F.ToolStripDropDownMenu { ShowImageMargin = false, ShowCheckMargin = false };
        controlMenu.DropDownDirection = F.ToolStripDropDownDirection.BelowLeft;
        controlMenu.DropDownItems.AddRange([displayStatus, new F.ToolStripSeparator(), resizeMenu, imageButton,
            imageShortcut, fullscreenButton, minimizeFullscreen, new F.ToolStripSeparator(), disconnectButton]);
        foreach (var item in new F.ToolStripItem[] { closeButton, maximizeButton, minimizeButton, controlMenu })
        {
            item.Alignment = F.ToolStripItemAlignment.Right;
            item.Overflow = F.ToolStripItemOverflow.Never;
        }
        toolbar.ShowItemToolTips = true;
        toolbar.CanOverflow = false;
        toolbar.AccessibleName = "远程桌面标题栏";
        toolbar.Font = toolbarFont;
        toolbar.Items.AddRange([serverLabel, closeButton, maximizeButton, minimizeButton, controlMenu]);
        SizeChanged += (_, _) => UpdateCaptionButtons();
        foreach (var popup in new[] { controlMenu.DropDown, resizeMenu.DropDown })
            popup.SizeChanged += (_, _) => ShapeMenu(popup);
        controlMenu.DropDownClosed += (_, _) =>
        {
            if (fullscreen) toolbarVisibleUntil = DateTime.UtcNow.AddSeconds(2);
        };
        ApplyToolbarTheme(light);
    }

    private int UiPixels(int value) => (int)Math.Round(value * DeviceDpi / 96d);

    private void ApplyToolbarMetrics()
    {
        SuspendLayout();
        toolbar.SuspendLayout();
        toolbar.Height = TitleBarHeight;
        toolbar.ImageScalingSize = new Size(UiPixels(16), UiPixels(16));
        toolbar.Padding = new F.Padding(UiPixels(10), 0, UiPixels(4), 0);
        foreach (F.ToolStripItem item in toolbar.Items)
        {
            item.Margin = new F.Padding(UiPixels(1), UiPixels(3), UiPixels(1), UiPixels(3));
            item.Padding = new F.Padding(UiPixels(8), 0, UiPixels(8), 0);
            item.TextImageRelation = F.TextImageRelation.ImageBeforeText;
        }
        foreach (var item in new[] { minimizeButton, maximizeButton, closeButton })
        {
            item.DisplayStyle = F.ToolStripItemDisplayStyle.Image;
            item.AutoSize = false;
            item.Size = new Size(UiPixels(36), UiPixels(26));
        }
        controlMenu.Margin = new F.Padding(UiPixels(4), UiPixels(3), UiPixels(7), UiPixels(3));
        ConfigureMenuMetrics(controlMenu.DropDown, 224);
        ConfigureMenuMetrics(resizeMenu.DropDown, 222);
        UpdateFullscreenToolbar();
        UpdateToolbarRenderer();
        toolbar.ResumeLayout();
        ResumeLayout();
    }

    private int TitleBarHeight => UiPixels(34);

    private void ConfigureMenuMetrics(F.ToolStripDropDown popup, int width)
    {
        popup.Font = menuFont;
        popup.Padding = new F.Padding(UiPixels(6), UiPixels(6), UiPixels(6), UiPixels(6));
        popup.MinimumSize = new Size(UiPixels(width + 12), 0);
        foreach (F.ToolStripItem item in popup.Items)
        {
            item.AutoSize = false;
            item.Font = menuFont;
            item.Margin = F.Padding.Empty;
            item.Size = new Size(UiPixels(width), UiPixels(item is F.ToolStripSeparator ? 9 : item == displayStatus ? 36 : 30));
        }
        ShapeMenu(popup);
    }

    private void ShapeMenu(F.ToolStripDropDown popup)
    {
        if (popup.Width < 2 || popup.Height < 2) return;
        using var outline = RoundedPath(new Rectangle(0, 0, popup.Width, popup.Height), UiPixels(10));
        var old = popup.Region;
        popup.Region = new Region(outline);
        old?.Dispose();
    }

    private void UpdateFullscreenToolbar()
    {
        fullscreenButton.Text = fullscreen ? "退出全屏" : "进入全屏";
        minimizeFullscreen.Available = fullscreen;
        toolbar.SetDragThrough(!fullscreen);
        serverLabel.Available = minimizeButton.Available = maximizeButton.Available = closeButton.Available = !fullscreen;
        controlMenu.ShowDropDownArrow = !fullscreen;
        if (fullscreen)
        {
            toolbar.Size = new Size(UiPixels(42), TitleBarHeight);
            toolbar.Location = new Point(Math.Max(0, ClientSize.Width - UiPixels(56)), UiPixels(10));
        }
        controlMenu.DisplayStyle = fullscreen ? F.ToolStripItemDisplayStyle.Image : F.ToolStripItemDisplayStyle.ImageAndText;
        controlMenu.Padding = new F.Padding(UiPixels(6), 0, UiPixels(6), 0);
        controlMenu.Margin = fullscreen ? F.Padding.Empty : new F.Padding(UiPixels(4), UiPixels(3), UiPixels(7), UiPixels(3));
        toolbar.Padding = fullscreen ? new F.Padding(0, 0, UiPixels(4), 0) : new F.Padding(UiPixels(10), 0, UiPixels(4), 0);
        RefreshToolbarIcons();
    }

    private void UpdateCaptionButtons()
    {
        string label = WindowState == F.FormWindowState.Maximized ? "向下还原" : "最大化";
        if (maximizeButton.Text == label) return;
        maximizeButton.Text = maximizeButton.ToolTipText = label;
        SetIcon(maximizeButton, WindowState == F.FormWindowState.Maximized ? Glyph.Restore : Glyph.Maximize);
    }

    private void SetDisplayStatus(string text, bool resolution = false)
    {
        resolutionText = text;
        hasResolution = resolution;
        displayStatus.ToolTipText = resolution ? $"当前远程桌面分辨率 {text}" : text;
        displayStatus.AccessibleName = displayStatus.ToolTipText;
        displayStatus.Text = displayStatus.ToolTipText;
        displayStatus.Invalidate();
    }

    private void ReportClipboardStatus(string text)
    {
        if (IsDisposed || !IsHandleCreated || !Visible) return;
        var point = PointToClient(toolbar.PointToScreen(new Point(controlMenu.Bounds.Left, toolbar.Height)));
        clipboardFeedback.Show(text, this, Math.Max(UiPixels(8), point.X - UiPixels(162)), point.Y + UiPixels(6), 2600);
    }

    internal void ApplyToolbarTheme(bool light)
    {
        toolbarPalette = ToolbarPalette.For(light);
        UpdateToolbarRenderer();
        toolbar.BackColor = toolbarPalette.Surface;
        controlMenu.DropDown.BackColor = resizeMenu.DropDown.BackColor = toolbarPalette.Surface;
        toolbar.ForeColor = toolbarPalette.Text;
        RefreshToolbarIcons();
        toolbar.Invalidate();
    }

    private void UpdateToolbarRenderer()
    {
        var renderer = new DesktopToolbarRenderer(this);
        toolbar.Renderer = controlMenu.DropDown.Renderer = resizeMenu.DropDown.Renderer = renderer;
    }

    private sealed class CaptionStrip : F.ToolStrip
    {
        private bool dragThrough;
        internal void SetDragThrough(bool value) => dragThrough = value;
        internal bool IsDragArea(Point point) => GetItemAt(point) is null or F.ToolStripLabel;

        protected override void WndProc(ref F.Message message)
        {
            if (dragThrough && message.Msg == 0x84 && IsDragArea(PointToClient(ScreenPoint(message.LParam))))
            {
                message.Result = -1; // HTTRANSPARENT routes the draggable area to the form.
                return;
            }
            base.WndProc(ref message);
        }
    }

    private static Point ScreenPoint(nint value) => new(unchecked((short)(long)value), unchecked((short)((long)value >> 16)));

    private enum Glyph { Monitor, Display, Minimize, Maximize, Restore, Close, Clipboard, Keyboard, Fullscreen, Disconnect, Check }

    private void RefreshToolbarIcons()
    {
        SetIcon(serverLabel, Glyph.Monitor);
        SetIcon(controlMenu, Glyph.Display);
        SetIcon(minimizeButton, Glyph.Minimize);
        SetIcon(maximizeButton, WindowState == F.FormWindowState.Maximized ? Glyph.Restore : Glyph.Maximize);
        SetIcon(closeButton, Glyph.Close);
    }

    private void SetIcon(F.ToolStripItem item, Glyph icon)
    {
        var prior = item.Image;
        var image = new Bitmap(UiPixels(16), UiPixels(16));
        using (var graphics = Graphics.FromImage(image))
            DrawGlyph(graphics, new Rectangle(Point.Empty, image.Size), icon, toolbarPalette.Muted);
        item.Image = image;
        prior?.Dispose();
    }

    private static void DrawGlyph(Graphics graphics, Rectangle bounds, Glyph icon, Color color)
    {
        var state = graphics.Save();
        using (var pen = new Pen(color, 1.35f)
               { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.TranslateTransform(bounds.Left, bounds.Top);
            graphics.ScaleTransform(bounds.Width / 16f, bounds.Height / 16f);
            switch (icon)
            {
                case Glyph.Monitor:
                    graphics.DrawRectangle(pen, 2, 2.7f, 12, 8.5f);
                    graphics.DrawLine(pen, 8, 11.2f, 8, 14);
                    graphics.DrawLine(pen, 5, 14, 11, 14);
                    break;
                case Glyph.Display:
                    graphics.DrawLine(pen, 2.5f, 5, 6, 5);
                    graphics.DrawLine(pen, 8, 5, 13.5f, 5);
                    graphics.DrawLine(pen, 6.5f, 3, 6.5f, 7);
                    graphics.DrawLine(pen, 2.5f, 11, 9, 11);
                    graphics.DrawLine(pen, 11, 11, 13.5f, 11);
                    graphics.DrawLine(pen, 10, 9, 10, 13);
                    break;
                case Glyph.Maximize:
                    graphics.DrawRectangle(pen, 3.6f, 3.6f, 8.8f, 8.8f);
                    break;
                case Glyph.Restore:
                    graphics.DrawRectangle(pen, 3, 6, 7, 7);
                    graphics.DrawLines(pen, new Point[] { new(6, 4), new(6, 3), new(13, 3), new(13, 10), new(12, 10) });
                    break;
                case Glyph.Minimize:
                    graphics.DrawLine(pen, 3, 8, 13, 8);
                    break;
                case Glyph.Close:
                    graphics.DrawLine(pen, 4, 4, 12, 12);
                    graphics.DrawLine(pen, 12, 4, 4, 12);
                    break;
                case Glyph.Clipboard:
                    graphics.DrawLines(pen, [new Point(5, 3), new Point(3, 3), new Point(3, 14), new Point(13, 14), new Point(13, 3), new Point(11, 3)]);
                    graphics.DrawRectangle(pen, 5, 2, 6, 3);
                    graphics.DrawLine(pen, 6, 9, 10, 9);
                    break;
                case Glyph.Keyboard:
                    graphics.DrawRectangle(pen, 2, 4, 12, 8);
                    graphics.DrawLine(pen, 5, 7, 6, 7);
                    graphics.DrawLine(pen, 10, 7, 11, 7);
                    graphics.DrawLine(pen, 6, 9.5f, 10, 9.5f);
                    break;
                case Glyph.Fullscreen:
                    for (int corner = 0; corner < 4; corner++)
                    {
                        graphics.DrawLines(pen, [new Point(3, 6), new Point(3, 3), new Point(6, 3)]);
                        graphics.TranslateTransform(8, 8);
                        graphics.RotateTransform(90);
                        graphics.TranslateTransform(-8, -8);
                    }
                    break;
                case Glyph.Disconnect:
                    graphics.DrawArc(pen, 2.6f, 2.7f, 10.8f, 10.8f, -53, 286);
                    graphics.DrawLine(pen, 8, 1.4f, 8, 7.7f);
                    break;
                case Glyph.Check:
                    graphics.DrawLines(pen, [new Point(3, 8), new Point(6, 11), new Point(13, 4)]);
                    break;
            }
        }
        graphics.Restore(state);
    }

    private void DisposeToolbarResources()
    {
        clipboardFeedback.Dispose();
        foreach (var item in new F.ToolStripItem[] { serverLabel, controlMenu, minimizeButton, maximizeButton, closeButton })
        {
            var image = item.Image;
            item.Image = null;
            image?.Dispose();
        }
        toolbarFont.Dispose();
        menuFont.Dispose();
        resolutionFont.Dispose();
    }

    private sealed record ToolbarPalette(Color Surface, Color Text, Color Muted, Color Border, Color Hover, Color Pressed, Color Danger, Color DangerHover)
    {
        internal static ToolbarPalette For(bool light)
        {
            if (F.SystemInformation.HighContrast)
                return new(SystemColors.Window, SystemColors.WindowText, SystemColors.WindowText, SystemColors.WindowText,
                    SystemColors.Control, SystemColors.Control, SystemColors.WindowText, SystemColors.Control);
            return light
                ? new(Color.FromArgb(247, 246, 243), Color.FromArgb(40, 39, 36), Color.FromArgb(98, 95, 90),
                    Color.FromArgb(222, 220, 214), Color.FromArgb(235, 233, 228), Color.FromArgb(225, 222, 216),
                    Color.FromArgb(157, 55, 48), Color.FromArgb(248, 230, 226))
                : new(Color.FromArgb(28, 28, 28), Color.FromArgb(238, 236, 232), Color.FromArgb(178, 174, 167),
                    Color.FromArgb(55, 54, 52), Color.FromArgb(43, 42, 41), Color.FromArgb(56, 54, 52),
                    Color.FromArgb(242, 161, 153), Color.FromArgb(68, 40, 37));
        }
    }

    private static GraphicsPath RoundedPath(Rectangle bounds, int radius)
    {
        int diameter = Math.Max(1, Math.Min(radius * 2, Math.Min(bounds.Width, bounds.Height)));
        var path = new GraphicsPath();
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    private sealed class DesktopToolbarRenderer(RdpDesktop owner)
        : F.ToolStripProfessionalRenderer(new ToolbarMenuColors(owner.toolbarPalette))
    {
        private ToolbarPalette Palette => owner.toolbarPalette;
        private int Px(int value) => owner.UiPixels(value);
        private const F.TextFormatFlags TextFlags = F.TextFormatFlags.NoPrefix | F.TextFormatFlags.SingleLine |
            F.TextFormatFlags.VerticalCenter | F.TextFormatFlags.EndEllipsis | F.TextFormatFlags.NoPadding;

        protected override void OnRenderToolStripBackground(F.ToolStripRenderEventArgs e) => e.Graphics.Clear(Palette.Surface);

        protected override void OnRenderToolStripBorder(F.ToolStripRenderEventArgs e)
        {
            using var pen = new Pen(Palette.Border);
            if (e.ToolStrip is F.ToolStripDropDown)
            {
                if (e.ToolStrip.Width < 2 || e.ToolStrip.Height < 2) return;
                using var border = RoundedPath(new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1), Px(10));
                e.Graphics.DrawPath(pen, border);
            }
            else
                e.Graphics.DrawLine(pen, 0, e.ToolStrip.Height - 1, e.ToolStrip.Width, e.ToolStrip.Height - 1);
        }

        protected override void OnRenderSeparator(F.ToolStripSeparatorRenderEventArgs e)
        {
            using var pen = new Pen(Palette.Border);
            int y = e.Item.Height / 2;
            e.Graphics.DrawLine(pen, Px(8), y, e.Item.Width - Px(8), y);
        }

        protected override void OnRenderButtonBackground(F.ToolStripItemRenderEventArgs e) => DrawButton(e);
        protected override void OnRenderDropDownButtonBackground(F.ToolStripItemRenderEventArgs e) => DrawButton(e);
        protected override void OnRenderLabelBackground(F.ToolStripItemRenderEventArgs e)
        {
            if (e.Item != owner.displayStatus) return;
            var row = new Rectangle(Px(10), 0, e.Item.Width - Px(20), e.Item.Height);
            if (!owner.hasResolution)
            {
                F.TextRenderer.DrawText(e.Graphics, owner.resolutionText, owner.menuFont, row, Palette.Muted, TextFlags);
                return;
            }
            F.TextRenderer.DrawText(e.Graphics, "当前分辨率", owner.menuFont, row, Palette.Muted, TextFlags);
            var value = new Rectangle(row.Right - Px(96), (row.Height - Px(23)) / 2, Px(96), Px(23));
            Paint(e.Graphics, value, Palette.Hover);
            F.TextRenderer.DrawText(e.Graphics, owner.resolutionText, owner.resolutionFont, value, Palette.Text, TextFlags | F.TextFormatFlags.HorizontalCenter);
        }

        protected override void OnRenderMenuItemBackground(F.ToolStripItemRenderEventArgs e)
        {
            var item = e.Item;
            bool selectedMode = item.Owner == owner.resizeMenu.DropDown && item is F.ToolStripMenuItem { Checked: true };
            if (item.Enabled && (item.Selected || selectedMode))
                Paint(e.Graphics, new Rectangle(Px(2), 1, item.Width - Px(4), item.Height - 2), item == owner.disconnectButton ? Palette.DangerHover : Palette.Hover);
            Glyph? glyph = item == owner.resizeMenu ? Glyph.Display : item == owner.imageButton ? Glyph.Clipboard :
                item == owner.imageShortcut ? (owner.imageShortcut.Checked ? Glyph.Check : Glyph.Keyboard) :
                item == owner.fullscreenButton ? Glyph.Fullscreen : item == owner.minimizeFullscreen ? Glyph.Minimize :
                item == owner.disconnectButton ? Glyph.Disconnect : selectedMode ? Glyph.Check : null;
            if (glyph is { } icon)
                DrawGlyph(e.Graphics, new Rectangle(Px(10), (item.Height - Px(14)) / 2, Px(14), Px(14)), icon,
                    !item.Enabled ? SystemColors.GrayText : item == owner.disconnectButton ? Palette.Danger : Palette.Muted);
        }

        protected override void OnRenderArrow(F.ToolStripArrowRenderEventArgs e)
        {
            if (e.Item == owner.resizeMenu)
                e.ArrowRectangle = new Rectangle(Math.Max(0, e.Item.Width - Px(23)), 0, Px(15), e.Item.Height);
            e.ArrowColor = Palette.Muted;
            base.OnRenderArrow(e);
        }

        protected override void OnRenderItemText(F.ToolStripItemTextRenderEventArgs e)
        {
            if (e.Item == owner.displayStatus) return;
            e.TextColor = !e.Item.Enabled ? SystemColors.GrayText : e.Item == owner.disconnectButton ? Palette.Danger : Palette.Text;
            if (e.Item is F.ToolStripMenuItem && e.Item.Owner is F.ToolStripDropDown)
            {
                int start = Px(34);
                var text = new Rectangle(start, 0, Math.Max(1, e.Item.Width - start - Px(e.Item == owner.imageShortcut ? 65 : 24)), e.Item.Height);
                F.TextRenderer.DrawText(e.Graphics, e.Text, owner.menuFont, text, e.TextColor, TextFlags);
                if (e.Item == owner.imageShortcut)
                {
                    var key = new Rectangle(e.Item.Width - Px(58), (e.Item.Height - Px(21)) / 2, Px(47), Px(21));
                    Paint(e.Graphics, key, Palette.Hover);
                    F.TextRenderer.DrawText(e.Graphics, "Ctrl+V", owner.resolutionFont, key, Palette.Muted, TextFlags | F.TextFormatFlags.HorizontalCenter);
                }
                return;
            }
            base.OnRenderItemText(e);
        }

        private void DrawButton(F.ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Enabled || !(e.Item.Selected || e.Item.Pressed)) return;
            var fill = e.Item == owner.closeButton ? Palette.DangerHover : e.Item.Pressed ? Palette.Pressed : Palette.Hover;
            Paint(e.Graphics, new Rectangle(1, 1, e.Item.Width - 3, e.Item.Height - 3), fill);
        }

        private void Paint(Graphics graphics, Rectangle bounds, Color fill)
        {
            if (bounds.Width < 2 || bounds.Height < 2) return;
            using var path = RoundedPath(bounds, Px(6));
            var smoothing = graphics.SmoothingMode;
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using var brush = new SolidBrush(fill);
            graphics.FillPath(brush, path);
            graphics.SmoothingMode = smoothing;
        }
    }

    private sealed class ToolbarMenuColors(ToolbarPalette palette) : F.ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground => palette.Surface;
        public override Color ImageMarginGradientBegin => palette.Surface;
        public override Color ImageMarginGradientMiddle => palette.Surface;
        public override Color ImageMarginGradientEnd => palette.Surface;
        public override Color MenuBorder => palette.Border;
        public override Color CheckBackground => palette.Hover;
        public override Color CheckSelectedBackground => palette.Pressed;
    }
}
