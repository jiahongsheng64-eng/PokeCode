using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace PokeCode.Desktop;

public partial class App
{
    private readonly Dictionary<string,MainWindow> executorWindows=new(StringComparer.Ordinal);
    private ExecutorSelectorWindow? selector;
    private MainWindow? reopenAfterExit;
    private ShutdownMode? reopenShutdownMode;
    private void QueueReopen(MainWindow window)
    {
        reopenShutdownMode??=ShutdownMode;ShutdownMode=ShutdownMode.OnExplicitShutdown;reopenAfterExit=window;
    }
    private void RestoreReopenShutdownMode()
    {
        if(reopenShutdownMode is {} mode){reopenShutdownMode=null;ShutdownMode=mode;}
    }
    internal void CancelQueuedReopen(MainWindow window)
    {
        if(!ReferenceEquals(reopenAfterExit,window))return;
        reopenAfterExit=null;RestoreReopenShutdownMode();
    }
    internal static bool ValidExecutor(string value)=>value is "claude" or "antigravity";
    internal void ShowExecutorSelector()
    {
        if(selector is {} existing){if(existing.WindowState==WindowState.Minimized)existing.WindowState=WindowState.Normal;existing.Show();existing.Activate();return;}
        var next=new ExecutorSelectorWindow(this);selector=next;
        next.Closed+=(_,_)=>{if(ReferenceEquals(selector,next))selector=null;};next.Show();next.Activate();
    }
    internal bool ExecutorOpen(string executor)=>executorWindows.ContainsKey(executor);
    internal void ActivateApplication()
    {
        var workspace=executorWindows.Values.FirstOrDefault(window=>window.IsActive)
            ??executorWindows.Values.FirstOrDefault(window=>window.IsVisible&&!window.PreparingFirstFrame)
            ??executorWindows.Values.FirstOrDefault();
        if(workspace!=null){if(workspace.ExitInProgress)QueueReopen(workspace);else workspace.ActivateRunningWindow();return;}
        ShowExecutorSelector();
    }
    internal bool ServerInUse(string id,MainWindow except)=>executorWindows.Values.Any(window=>!ReferenceEquals(window,except)&&window.UsesServer(id));
    internal void OpenExecutor(string executor)
    {
        if(!ValidExecutor(executor))throw new ArgumentException("未知工作模式。");
        if(executorWindows.TryGetValue(executor,out var existing)){selector?.Close();if(existing.ExitInProgress)QueueReopen(existing);else existing.ActivateRunningWindow();return;}
        else
        {
            var window=new MainWindow(["--executor",executor]);executorWindows.Add(executor,window);
            MainWindow=window;window.Closed+=(_,_)=>{
                executorWindows.Remove(executor);
                if(ReferenceEquals(reopenAfterExit,window))
                {
                    reopenAfterExit=null;
                    try{OpenExecutor(executor);}finally{RestoreReopenShutdownMode();}
                }
            };
            window.ShowPreparedWindow();selector?.Close();
        }
    }
}

// Cards are usable on the first native frame. Only the chosen workbench
// starts its browser and server connections.
internal sealed class ExecutorSelectorWindow : Window
{
    private readonly App owner;
    private readonly Border surface;
    private readonly SelectorArtwork artwork=new();
    private readonly Grid choices=new(){MaxWidth=706,HorizontalAlignment=HorizontalAlignment.Stretch};
    private readonly TextBlock status=new(){FontSize=12,TextAlignment=TextAlignment.Center,TextWrapping=TextWrapping.Wrap,MinHeight=20,Margin=new Thickness(0,20,0,0)};
    private readonly List<Button> cards=[];
    private readonly SelectorMotion motion=new();
    private readonly Ellipse warmGlow=new(){Width=520,Height=480,HorizontalAlignment=HorizontalAlignment.Left,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(-110,-50,0,0),IsHitTestVisible=false};
    private readonly Ellipse coolGlow=new(){Width=520,Height=480,HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,-50,-110,0),IsHitTestVisible=false};
    private readonly Button themeButton;
    private bool dark,opening,closed;
    private static readonly ControlTemplate CardTemplate=(ControlTemplate)XamlReader.Parse("""
        <ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" TargetType="Button">
          <Border Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="18" Padding="{TemplateBinding Padding}">
            <ContentPresenter HorizontalAlignment="Stretch" VerticalAlignment="Stretch"/>
          </Border>
        </ControlTemplate>
        """);
    private static readonly ControlTemplate CaptionTemplate=(ControlTemplate)XamlReader.Parse("""
        <ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" TargetType="Button">
          <Border x:Name="Frame" CornerRadius="6" Background="Transparent"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
          <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Frame" Property="Background" Value="#18808080"/></Trigger><Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Frame" Property="Background" Value="#28808080"/></Trigger></ControlTemplate.Triggers>
        </ControlTemplate>
        """);
    internal ExecutorSelectorWindow(App owner)
    {
        this.owner=owner;Title="PokeCode";Width=1000;Height=700;MinWidth=720;MinHeight=520;FontFamily=new FontFamily("Segoe UI");WindowStartupLocation=WindowStartupLocation.CenterScreen;
        Icon=BitmapFrame.Create(new Uri("pack://application:,,,/Icons/pokecode-shortcut.ico"));
        WindowStyle=WindowStyle.None;ResizeMode=ResizeMode.CanResize;
        System.Windows.Shell.WindowChrome.SetWindowChrome(this,new System.Windows.Shell.WindowChrome{CaptionHeight=0,ResizeBorderThickness=new Thickness(6),GlassFrameThickness=new Thickness(0),CornerRadius=new CornerRadius(12),UseAeroCaptionButtons=false});
        var root=new Grid{ClipToBounds=true};root.RowDefinitions.Add(new(){Height=new GridLength(36)});root.RowDefinitions.Add(new(){Height=new GridLength(1,GridUnitType.Star)});
        Grid.SetRowSpan(warmGlow,2);Grid.SetRowSpan(coolGlow,2);root.Children.Add(warmGlow);root.Children.Add(coolGlow);
        Grid.SetRowSpan(motion,2);root.Children.Add(motion);
        root.MouseMove+=(_,e)=>motion.Pointer(e.GetPosition(motion));root.MouseLeave+=(_,_)=>motion.Pointer(new Point(motion.ActualWidth/2,motion.ActualHeight/2));
        var caption=new Grid{Background=Brushes.Transparent};caption.ColumnDefinitions.Add(new());caption.ColumnDefinitions.Add(new(){Width=GridLength.Auto});
        caption.Children.Add(new TextBlock{Text="PokeCode",FontSize=12,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(18,0,0,0),Opacity=.65});
        caption.MouseLeftButtonDown+=(_,e)=>{if(FindButton(e.OriginalSource as DependencyObject))return;if(e.ClickCount==2)ToggleMaximize();else DragMove();};
        var controls=new StackPanel{Orientation=Orientation.Horizontal};Grid.SetColumn(controls,1);caption.Children.Add(controls);
        themeButton=CaptionButton("切换深浅主题",()=>ApplyTheme(!dark,true));controls.Children.Add(themeButton);
        controls.Children.Add(CaptionButton("最小化",()=>WindowState=WindowState.Minimized,"M3 8H13"));
        controls.Children.Add(CaptionButton("最大化或还原",ToggleMaximize,"M3 3H13V13H3Z"));
        controls.Children.Add(CaptionButton("关闭",Close,"M4 4L12 12M12 4L4 12"));root.Children.Add(caption);

        Grid.SetRowSpan(artwork,2);
        root.Children.Insert(0,artwork);
        motion.SceneFrame=artwork.UpdateMotion;
        var center=new StackPanel{VerticalAlignment=VerticalAlignment.Bottom};
        Grid.SetRow(center,1);
        root.Children.Add(center);
        var label=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Center,Margin=new Thickness(0,0,0,16)};
        Border Divider(double width,double height)
        {
            var rule=new Border{Width=width,Height=height};
            rule.SetResourceReference(Border.BackgroundProperty,"SelectorDivider");
            return rule;
        }
        label.Children.Add(Divider(62,1));
        label.Children.Add(new TextBlock{Text="选择工作台",FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=14,Opacity=.77,Margin=new Thickness(17,0,17,0)});
        label.Children.Add(Divider(62,1));
        center.Children.Add(label);
        status.Margin=new Thickness(0,4,0,0);
        var separator=Divider(1,54);
        Grid.SetColumn(separator,1);
        choices.Children.Add(separator);
        root.SizeChanged+=(_,_)=>{
            double free=Math.Max(0,root.ActualHeight-162-36);
            double width=Math.Min(root.ActualWidth,free*3);
            double extra=free-width/3;
            artwork.ArrangeScene(width,36+extra*.38);
            center.Margin=new Thickness(12,0,12,extra*.46);
        };
        choices.ColumnDefinitions.Add(new());choices.ColumnDefinitions.Add(new(){Width=new GridLength(16)});choices.ColumnDefinitions.Add(new());
        AddCard("claude","Claude Code","claude-selector.png",Color.FromRgb(217,119,87),0);
        AddCard("antigravity","Antigravity","antigravity-selector.png",Color.FromRgb(100,146,255),2);
        center.Children.Add(choices);center.Children.Add(status);
        surface=new Border{Padding=new Thickness(0),Child=root,CornerRadius=new CornerRadius(12)};Content=surface;
        ApplyTheme(ReadTheme(),false);
        ContentRendered+=(_,_)=>{
            if(!Motion)return;
            for(int i=0;i<cards.Count;i++){
                var transforms=(TransformGroup)cards[i].RenderTransform;
                ((TranslateTransform)transforms.Children[1]).BeginAnimation(TranslateTransform.YProperty,new DoubleAnimation(9,0,TimeSpan.FromMilliseconds(260+i*35)){EasingFunction=new CubicEase{EasingMode=EasingMode.EaseOut}});
            }
        };
        Closed+=(_,_)=>{closed=true;motion.Dispose();};
    }
    private static bool Motion=>SystemParameters.ClientAreaAnimation&&!SystemParameters.HighContrast;
    private static bool FindButton(DependencyObject? node){while(node!=null){if(node is Button)return true;node=VisualTreeHelper.GetParent(node);}return false;}
    private Button CaptionButton(string name,Action action,string? geometry=null)
    {
        var button=new Button{Width=38,Height=32,Template=CaptionTemplate,Cursor=Cursors.Hand,ToolTip=name,Focusable=true};
        AutomationProperties.SetName(button,name);button.SetResourceReference(ForegroundProperty,"SelectorText");if(geometry!=null)button.Content=LineIcon(geometry);
        button.Click+=(_,_)=>action();return button;
    }
    private static FrameworkElement LineIcon(string geometry)
    {
        var shape=new System.Windows.Shapes.Path{Data=Geometry.Parse(geometry),StrokeThickness=1.35,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};shape.SetResourceReference(System.Windows.Shapes.Shape.StrokeProperty,"SelectorText");
        var canvas=new Canvas{Width=16,Height=16};canvas.Children.Add(shape);return canvas;
    }
    private void ToggleMaximize()=>WindowState=WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized;
    private void AddCard(string mode,string name,string asset,Color accent,int column)
    {
        var transform=new TransformGroup();transform.Children.Add(new ScaleTransform(1,1));transform.Children.Add(new TranslateTransform());transform.Children.Add(new SkewTransform());
        var button=new Button{MinHeight=102,Template=CardTemplate,Padding=new Thickness(0),BorderThickness=new Thickness(1),Cursor=Cursors.Hand,RenderTransform=transform,RenderTransformOrigin=new Point(.5,.5),Tag=mode,FocusVisualStyle=null};
        button.SetResourceReference(BackgroundProperty,"SelectorCard");button.SetResourceReference(BorderBrushProperty,"SelectorLine");button.SetResourceReference(ForegroundProperty,"SelectorText");AutomationProperties.SetName(button,(owner.ExecutorOpen(mode)?"返回 ":"打开 ")+name);
        button.ToolTip=owner.ExecutorOpen(mode)?"返回已打开的窗口":null;
        var content=new Grid{ClipToBounds=true};
        var halo=Glow(accent,.25);
        var glow=new Border{CornerRadius=new CornerRadius(18),Opacity=0,IsHitTestVisible=false,Background=halo};content.Children.Add(glow);

        var row=new Grid{Margin=new Thickness(25,14,25,14),HorizontalAlignment=HorizontalAlignment.Center};
        row.ColumnDefinitions.Add(new(){Width=GridLength.Auto});row.ColumnDefinitions.Add(new());row.ColumnDefinitions.Add(new(){Width=GridLength.Auto});
        var image=new Image{Source=new BitmapImage(new Uri("pack://application:,,,/Icons/"+asset)),Width=51,Height=51,Margin=new Thickness(0,0,20,0)};
        RenderOptions.SetBitmapScalingMode(image,BitmapScalingMode.HighQuality);row.Children.Add(image);
        var text=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
        text.Children.Add(new TextBlock{Text=name,FontSize=22,FontWeight=FontWeights.SemiBold});
        text.Children.Add(new TextBlock{Text=owner.ExecutorOpen(mode)?"返回已打开窗口":"打开工作台",FontSize=13,Opacity=.68,Margin=new Thickness(1,6,0,0)});
        Grid.SetColumn(text,1);row.Children.Add(text);
        var next=new Border{Margin=new Thickness(22,0,0,0),Width=34,Height=34,CornerRadius=new CornerRadius(17),Background=new SolidColorBrush(Color.FromArgb(28,accent.R,accent.G,accent.B)),Child=new System.Windows.Shapes.Path{Stroke=new SolidColorBrush(accent),StrokeThickness=1.7,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,Data=Geometry.Parse("M0 6H14 M8 0L14 6 8 12")}};
        Grid.SetColumn(next,2);row.Children.Add(next);content.Children.Add(row);button.Content=content;
        void Feedback(bool hover,bool press=false){
            var scale=(ScaleTransform)transform.Children[0];var shift=(TranslateTransform)transform.Children[1];
            double size=press?.985:hover?1.012:1;double y=press?-1:hover?-4:0;
            Animate(scale,ScaleTransform.ScaleXProperty,size);Animate(scale,ScaleTransform.ScaleYProperty,size);Animate(shift,TranslateTransform.YProperty,y);Animate(glow,OpacityProperty,hover?1:0);
            button.BorderBrush=button.IsKeyboardFocused?new SolidColorBrush(Color.FromArgb(160,accent.R,accent.G,accent.B)):(Brush)Resources["SelectorLine"];
            if(!opening)motion.Target(hover?button.TranslatePoint(new Point(button.ActualWidth/2,button.ActualHeight/2),motion):null);
            if(!hover){halo.Center=halo.GradientOrigin=new Point(.5,.5);var tilt=(SkewTransform)transform.Children[2];Animate(tilt,SkewTransform.AngleXProperty,0);Animate(tilt,SkewTransform.AngleYProperty,0);}
        }
        button.MouseMove+=(_,e)=>{if(!Motion||opening)return;var p=e.GetPosition(button);var focus=new Point(.18+.64*p.X/Math.Max(1,button.ActualWidth),.3+.4*p.Y/Math.Max(1,button.ActualHeight));
            halo.Center=halo.GradientOrigin=focus;
            var tilt=(SkewTransform)transform.Children[2];Animate(tilt,SkewTransform.AngleXProperty,(p.X/Math.Max(1,button.ActualWidth)-.5)*2);Animate(tilt,SkewTransform.AngleYProperty,(.5-p.Y/Math.Max(1,button.ActualHeight))*2);};
        button.MouseEnter+=(_,_)=>Feedback(true);button.MouseLeave+=(_,_)=>Feedback(button.IsKeyboardFocused);
        button.PreviewMouseLeftButtonDown+=(_,_)=>Feedback(true,true);button.PreviewMouseLeftButtonUp+=(_,_)=>Feedback(button.IsMouseOver);
        button.GotKeyboardFocus+=(_,_)=>Feedback(true);button.LostKeyboardFocus+=(_,_)=>Feedback(button.IsMouseOver);
        button.Click+=(_,_)=>{
            if(opening)return;opening=true;foreach(var card in cards)card.IsEnabled=false;
            motion.Target(button.TranslatePoint(new Point(button.ActualWidth/2,button.ActualHeight/2),motion),true);
            if(Motion)foreach(var card in cards)Animate(card,OpacityProperty,ReferenceEquals(card,button)?1:.28);
            _=Dispatcher.InvokeAsync(()=>{
                if(closed)return;
                try{owner.OpenExecutor(mode);}
                catch(Exception){opening=false;motion.Target(null);status.Text="暂时无法打开工作台，请重试。";foreach(var card in cards){card.IsEnabled=true;card.Opacity=1;card.BeginAnimation(OpacityProperty,null);}}
            },DispatcherPriority.Background);
        };
        Grid.SetColumn(button,column);choices.Children.Add(button);cards.Add(button);
    }
    private static void Animate(Animatable target,DependencyProperty property,double value)
    {
        if(!Motion){target.BeginAnimation(property,null);target.SetValue(property,value);return;}
        target.BeginAnimation(property,new DoubleAnimation(value,TimeSpan.FromMilliseconds(180)){EasingFunction=new CubicEase{EasingMode=EasingMode.EaseOut}});
    }
    private static void Animate(UIElement target,DependencyProperty property,double value)
    {
        if(!Motion){target.BeginAnimation(property,null);target.SetValue(property,value);return;}
        target.BeginAnimation(property,new DoubleAnimation(value,TimeSpan.FromMilliseconds(180)));
    }
    private static RadialGradientBrush Glow(Color color,double opacity)=>new(){GradientOrigin=new Point(.5,.5),Center=new Point(.5,.5),RadiusX=.5,RadiusY=.5,GradientStops={new GradientStop(Color.FromArgb((byte)(255*opacity),color.R,color.G,color.B),0),new GradientStop(Colors.Transparent,.9)}};
    private static string ThemeFile=>System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode","selector-theme.txt");
    private static bool ReadTheme(){try{return File.ReadAllText(ThemeFile)=="dark";}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}}
    private void ApplyTheme(bool value,bool save)
    {
        dark=value;Background=Brush(dark?"#08091a":"#fffbf7");surface.Background=Background;motion.SetTheme(dark);
        Resources["SelectorText"]=Brush(dark?"#ecebe8":"#2b2926");Foreground=(Brush)Resources["SelectorText"];
        artwork.SetTheme(dark);
        Resources["SelectorDivider"]=Brush(dark?"#44cbd3ff":"#44292331");
        Resources["SelectorCard"]=Brushes.Transparent;Resources["SelectorLine"]=Brushes.Transparent;
        status.Foreground=Brush(dark?"#aaa59d":"#79736c");
        warmGlow.Fill=Glow(Color.FromRgb(217,119,87),dark?.10:.075);coolGlow.Fill=Glow(Color.FromRgb(100,146,255),dark?.10:.075);
        themeButton.Content=LineIcon(dark?"M8 5A3 3 0 1 0 8 11A3 3 0 1 0 8 5M8 1V2M8 14V15M1 8H2M14 8H15M3 3L4 4M12 12L13 13M3 13L4 12M12 4L13 3":"M13 10A6 6 0 0 1 6 3A6 6 0 1 0 13 10Z");
        foreach(var card in cards)card.SetResourceReference(BorderBrushProperty,"SelectorLine");
        if(save)try{Directory.CreateDirectory(System.IO.Path.GetDirectoryName(ThemeFile)!);File.WriteAllText(ThemeFile,dark?"dark":"light");}catch(IOException){}catch(UnauthorizedAccessException){}
    }
    private static SolidColorBrush Brush(string color)=>new((Color)ColorConverter.ConvertFromString(color));
}
