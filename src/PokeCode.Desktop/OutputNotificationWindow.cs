using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;
using Forms=System.Windows.Forms;

namespace PokeCode.Desktop;

// A non-activating reminder using the client's actual icon and current theme.
internal sealed class OutputNotificationWindow:IDisposable
{
    private readonly Window owner;
    private readonly Popup popup;
    private readonly Grid surface;
    private readonly Border card;
    private readonly TextBlock heading,context,brand,openLabel;
    private readonly Button close,open;
    private readonly OutputNotificationSound cue=new();
    private bool soundEnabled=true;
    internal bool SoundEnabled{get=>soundEnabled;set{soundEnabled=value;if(!value)cue.Stop();}}
    private readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromSeconds(9)};
    private readonly Queue<(string Title,string Context,Action? Activate,bool Audible)> pending=new();
    private Action? activate;
    private bool disposed;

    internal OutputNotificationWindow(Window owner,ImageSource icon,string applicationName="Claude Code")
    {
        this.owner=owner;
        var layout=new Grid();layout.ColumnDefinitions.Add(new(){Width=new GridLength(36)});layout.ColumnDefinitions.Add(new());layout.ColumnDefinitions.Add(new(){Width=new GridLength(25)});
        layout.RowDefinitions.Add(new(){Height=GridLength.Auto});layout.RowDefinitions.Add(new(){Height=GridLength.Auto});
        var image=new Image{Source=icon,Width=28,Height=28,VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(0,2,8,0)};layout.Children.Add(image);
        var text=new StackPanel{Margin=new Thickness(4,0,4,0)};Grid.SetColumn(text,1);layout.Children.Add(text);
        brand=new TextBlock{Text=applicationName,FontSize=11.5,Margin=new Thickness(0,0,7,7)};
        heading=new TextBlock{FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=14,FontWeight=FontWeights.Normal,MaxHeight=22,TextTrimming=TextTrimming.CharacterEllipsis,LineHeight=22,LineStackingStrategy=LineStackingStrategy.BlockLineHeight,TextWrapping=TextWrapping.Wrap};
        context=new TextBlock{FontSize=12,LineHeight=18,LineStackingStrategy=LineStackingStrategy.BlockLineHeight,TextWrapping=TextWrapping.Wrap,TextTrimming=TextTrimming.CharacterEllipsis,MaxHeight=36,Margin=new Thickness(0,3,0,0)};
        foreach(var child in new UIElement[]{brand,heading,context})text.Children.Add(child);
        var footer=new Grid{Margin=new Thickness(0,10,0,0)};Grid.SetRow(footer,1);Grid.SetColumnSpan(footer,3);layout.Children.Add(footer);
        open=Button("",12);open.HorizontalAlignment=HorizontalAlignment.Right;open.Padding=new Thickness(8,5,5,5);open.MinHeight=28;open.Click+=(_,_)=>Activate();footer.Children.Add(open);
        var actionContent=new StackPanel{Orientation=Orientation.Horizontal};openLabel=new TextBlock{Text="查看会话",FontFamily=new FontFamily("Microsoft YaHei UI"),VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,6,0)};actionContent.Children.Add(openLabel);actionContent.Children.Add(Glyph(open,"M9,5 L16,12 L9,19",10));open.Content=actionContent;
        close=Button("",12);close.Content=Glyph(close,"M5,5 L19,19 M19,5 L5,19",12);close.Padding=new Thickness(0);close.Width=24;close.Height=24;close.VerticalAlignment=VerticalAlignment.Top;close.ToolTip="关闭提醒";
        AutomationProperties.SetName(close,"关闭提醒");Grid.SetColumn(close,2);layout.Children.Add(close);close.Click+=(_,_)=>Next();
        card=new Border{CornerRadius=new CornerRadius(12),BorderThickness=new Thickness(1),Padding=new Thickness(16),Child=layout,Margin=new Thickness(10),SnapsToDevicePixels=true};
        // Keep the shadow on its own layer so it does not rasterize all of the text.
        var shadow=new Border{CornerRadius=new CornerRadius(12),Margin=new Thickness(10),IsHitTestVisible=false,Effect=new DropShadowEffect{BlurRadius=18,ShadowDepth=3,Opacity=.12}};
        shadow.SetBinding(Border.BackgroundProperty,new System.Windows.Data.Binding("Background"){Source=card});
        surface=new Grid{Width=380,UseLayoutRounding=true,SnapsToDevicePixels=true};surface.Children.Add(shadow);surface.Children.Add(card);
        TextElement.SetFontFamily(surface,new FontFamily("Segoe UI, Microsoft YaHei UI"));
        TextOptions.SetTextFormattingMode(surface,TextFormattingMode.Display);TextOptions.SetTextRenderingMode(surface,TextRenderingMode.ClearType);TextOptions.SetTextHintingMode(surface,TextHintingMode.Fixed);RenderOptions.SetClearTypeHint(card,ClearTypeHint.Enabled);
        AutomationProperties.SetName(surface,"Claude Code · 任务提醒");
        popup=new Popup{Child=surface,Placement=PlacementMode.AbsolutePoint,PlacementTarget=owner,AllowsTransparency=true,StaysOpen=true,Focusable=false};
        popup.Opened+=(_,_)=>{if(PresentationSource.FromVisual(surface) is HwndSource source)SetWindowText(source.Handle,"Claude Code · 任务提醒");Position();surface.Dispatcher.BeginInvoke(new Action(Position),DispatcherPriority.Loaded);};
        surface.SizeChanged+=(_,_)=>Position();
        surface.MouseEnter+=(_,_)=>timer.Stop();surface.MouseLeave+=(_,_)=>{if(popup.IsOpen)timer.Start();};
        surface.PreviewKeyDown+=(_,e)=>{if(e.Key==Key.Escape){e.Handled=true;Next();}};
        card.MouseLeftButtonUp+=(_,e)=>{if(activate!=null){Activate();e.Handled=true;}};
        timer.Tick+=(_,_)=>Next();
    }

    private static Button Button(string label,double size)
    {
        return new Button{Content=label,FontSize=size,BorderThickness=new Thickness(0),Cursor=Cursors.Hand,Template=ButtonTemplate(typeof(Button))};
    }
    private static ControlTemplate ButtonTemplate(Type type)
    {
        var border=new FrameworkElementFactory(typeof(Border)){Name="buttonSurface"};border.SetValue(Border.CornerRadiusProperty,new CornerRadius(6));
        border.SetBinding(Border.BackgroundProperty,new System.Windows.Data.Binding("Background"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        border.SetBinding(Border.PaddingProperty,new System.Windows.Data.Binding("Padding"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        var presenter=new FrameworkElementFactory(typeof(ContentPresenter));presenter.SetValue(ContentPresenter.HorizontalAlignmentProperty,HorizontalAlignment.Center);presenter.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);border.AppendChild(presenter);
        var template=new ControlTemplate(type){VisualTree=border};
        var hover=new Trigger{Property=UIElement.IsMouseOverProperty,Value=true};hover.Setters.Add(new Setter(Border.BackgroundProperty,new SolidColorBrush(Color.FromArgb(20,127,127,127)),"buttonSurface"));template.Triggers.Add(hover);
        return template;
    }
    private static UIElement Glyph(Control button,string geometry,double size=16)
    {
        var path=new System.Windows.Shapes.Path{Data=Geometry.Parse(geometry),Width=size,Height=size,Stretch=Stretch.Uniform,StrokeThickness=1.6,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};
        path.SetBinding(System.Windows.Shapes.Shape.StrokeProperty,new System.Windows.Data.Binding("Foreground"){Source=button});return path;
    }
    internal void Show(string title,string message,Action? action,bool audible=true)
    {
        if(disposed)return;
        if(popup.IsOpen){if(pending.Count<5)pending.Enqueue((title,message,action,audible));return;}
        Display(title,message,action,audible);
    }

    private void Display(string title,string message,Action? action,bool audible)
    {
        bool light=owner.Background is SolidColorBrush brush&&brush.Color.R+brush.Color.G+brush.Color.B>384;
        Brush color(byte r,byte g,byte b)=>new SolidColorBrush(Color.FromRgb(r,g,b));
        card.Background=light?color(252,251,249):color(32,32,32);card.BorderBrush=light?color(230,227,222):color(61,61,61);
        heading.Foreground=light?color(35,35,33):color(236,236,234);context.Foreground=brand.Foreground=close.Foreground=light?color(107,103,98):color(174,172,169);
        close.Background=open.Background=Brushes.Transparent;open.Foreground=light?color(78,74,70):color(202,199,195);
        heading.Text=title;context.Text=message.Trim().ReplaceLineEndings("\n");
        openLabel.Text=!audible?"打开主界面":"查看会话";AutomationProperties.SetName(open,openLabel.Text);activate=action;open.Visibility=action==null?Visibility.Collapsed:Visibility.Visible;
        card.Cursor=action==null?Cursors.Arrow:Cursors.Hand;card.ToolTip=action==null?null:!audible?"点击打开主界面":"点击查看会话";
        var screen=Forms.Screen.FromHandle(new WindowInteropHelper(owner).Handle).WorkingArea;
        var dpi=VisualTreeHelper.GetDpi(owner);popup.HorizontalOffset=screen.Right/dpi.DpiScaleX-400;popup.VerticalOffset=screen.Bottom/dpi.DpiScaleY-220;
        popup.IsOpen=true;timer.Start();if(audible&&soundEnabled)cue.Play();
    }

    private void Position()
    {
        if(!popup.IsOpen||PresentationSource.FromVisual(surface) is not HwndSource source)return;
        var screen=Forms.Screen.FromHandle(new WindowInteropHelper(owner).Handle).WorkingArea;
        var handle=source.Handle;if(!GetWindowRect(handle,out var bounds))return;
        // Keep WPF in charge of DIP size; moving between monitors must not resize it again.
        SetWindowPos(handle,new IntPtr(-1),Math.Max(screen.Left,screen.Right-(bounds.Right-bounds.Left)-12),Math.Max(screen.Top,screen.Bottom-(bounds.Bottom-bounds.Top)-12),0,0,0x0011);
    }

    private void Activate(){var action=activate;Dismiss();action?.Invoke();}
    private void Next(){timer.Stop();popup.IsOpen=false;activate=null;if(pending.TryDequeue(out var next))Display(next.Title,next.Context,next.Activate,next.Audible);}
    internal void Dismiss(){if(disposed)return;timer.Stop();pending.Clear();activate=null;popup.IsOpen=false;}
    public void Dispose(){if(disposed)return;disposed=true;timer.Stop();pending.Clear();activate=null;popup.IsOpen=false;popup.Child=null;cue.Dispose();}
    [StructLayout(LayoutKind.Sequential)] private struct WindowBounds{internal int Left,Top,Right,Bottom;}
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd,out WindowBounds rect);
    [DllImport("user32.dll",EntryPoint="SetWindowTextW",CharSet=CharSet.Unicode)] private static extern bool SetWindowText(IntPtr hwnd,string text);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd,IntPtr insertAfter,int x,int y,int width,int height,uint flags);
}
