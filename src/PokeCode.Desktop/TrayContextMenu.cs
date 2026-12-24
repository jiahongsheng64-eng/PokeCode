using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Interop;
using Forms=System.Windows.Forms;

namespace PokeCode.Desktop;

internal sealed class TrayContextMenu : IDisposable
{
    private readonly Window owner;
    private readonly ContextMenu menu;
    private readonly MenuItem exitItem;
    private NativePoint origin;
    private readonly Window anchor=new(){Width=1,Height=1,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,ShowInTaskbar=false,ShowActivated=true,Opacity=0,Topmost=true};

    internal TrayContextMenu(Window owner,string applicationName,Action show,Action open,Action exit)
    {
        this.owner=owner;
        menu=(ContextMenu)XamlReader.Parse("""
            <ContextMenu xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
                MinWidth="244" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="13"
                FontWeight="Normal" TextOptions.TextFormattingMode="Display" TextOptions.TextRenderingMode="ClearType"
                Padding="8" BorderThickness="1" HasDropShadow="True"
                KeyboardNavigation.DirectionalNavigation="Cycle">
              <ContextMenu.Resources>
                <Style TargetType="MenuItem">
                  <Setter Property="Height" Value="38"/>
                  <Setter Property="Padding" Value="12,0"/>
                  <Setter Property="Foreground" Value="{DynamicResource TrayText}"/>
                  <Setter Property="Template">
                    <Setter.Value>
                      <ControlTemplate TargetType="MenuItem">
                        <Border x:Name="Row" CornerRadius="6" Background="Transparent" Padding="{TemplateBinding Padding}">
                          <Grid>
                            <Grid.ColumnDefinitions><ColumnDefinition Width="28"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
                            <ContentPresenter ContentSource="Icon" VerticalAlignment="Center" HorizontalAlignment="Left"/>
                            <ContentPresenter Grid.Column="1" ContentSource="Header" RecognizesAccessKey="True" VerticalAlignment="Center"/>
                          </Grid>
                        </Border>
                        <ControlTemplate.Triggers>
                          <Trigger Property="IsHighlighted" Value="True"><Setter TargetName="Row" Property="Background" Value="{DynamicResource TrayHover}"/><Setter Property="Foreground" Value="{DynamicResource TraySelectedText}"/></Trigger>
                          <Trigger Property="IsEnabled" Value="False"><Setter TargetName="Row" Property="Opacity" Value="0.4"/></Trigger>
                        </ControlTemplate.Triggers>
                      </ControlTemplate>
                    </Setter.Value>
                  </Setter>
                </Style>
                <Style TargetType="Separator">
                  <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Separator"><Border Height="1" Margin="10,5" Background="{DynamicResource TrayBorder}"/></ControlTemplate></Setter.Value></Setter>
                </Style>
              </ContextMenu.Resources>
              <ContextMenu.Template>
                <ControlTemplate TargetType="ContextMenu">
                  <Border Background="{DynamicResource TraySurface}" BorderBrush="{DynamicResource TrayBorder}"
                      BorderThickness="1" CornerRadius="10" Padding="{TemplateBinding Padding}" SnapsToDevicePixels="True">
                    <StackPanel IsItemsHost="True" KeyboardNavigation.DirectionalNavigation="Cycle"/>
                  </Border>
                </ControlTemplate>
              </ContextMenu.Template>
            </ContextMenu>
            """);
        menu.Placement=PlacementMode.MousePoint;menu.PlacementTarget=anchor;
        menu.Items.Add(Item("显示主界面","M3,4 L17,4 17,16 3,16 Z M3,8 L17,8 M7,8 L7,16",show));
        menu.Items.Add(Item("多开应用","M9,4 L3,4 3,17 16,17 16,11 M14,2 L14,10 M10,6 L18,6",open));
        menu.Items.Add(new Separator{Style=(Style)menu.Resources[typeof(Separator)]});
        exitItem=Item("退出 "+applicationName+" 窗口","M10,3 L3,3 3,17 10,17 M8,10 L18,10 M14,6 L18,10 14,14",exit);
        menu.Items.Add(exitItem);
        menu.Opened+=(_,_)=>{PositionAbovePointer();menu.Focus();};
        menu.Closed+=(_,_)=>anchor.Hide();
    }

    private MenuItem Item(string label,string geometry,Action action)
    {
        var item=new MenuItem{Header=new TextBlock{Text=label,FontSize=13,FontWeight=FontWeights.Normal,LineHeight=22,LineStackingStrategy=LineStackingStrategy.BlockLineHeight}};
        System.Windows.Automation.AutomationProperties.SetName(item,label);
        var glyph=new System.Windows.Shapes.Path{Data=Geometry.Parse(geometry),Width=16,Height=16,Stretch=Stretch.Uniform,StrokeThickness=1.5,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};
        glyph.SetBinding(System.Windows.Shapes.Shape.StrokeProperty,new System.Windows.Data.Binding("Foreground"){Source=item});
        item.Icon=glyph;item.Click+=(_,_)=>{menu.IsOpen=false;action();};return item;
    }
    internal bool ExitEnabled{set=>exitItem.IsEnabled=value;}
    internal void Open()
    {
        bool light=owner.Background is SolidColorBrush brush&&brush.Color.R+brush.Color.G+brush.Color.B>384;
        Brush ColorBrush(string color)=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(color));
        bool contrast=SystemParameters.HighContrast;
        menu.Resources["TraySurface"]=contrast?SystemColors.MenuBrush:ColorBrush(light?"#FAFAF8":"#202020");
        menu.Resources["TrayText"]=contrast?SystemColors.MenuTextBrush:ColorBrush(light?"#252525":"#ECECEC");
        menu.Resources["TraySelectedText"]=contrast?SystemColors.HighlightTextBrush:menu.Resources["TrayText"];
        menu.Resources["TrayHover"]=contrast?SystemColors.HighlightBrush:ColorBrush(light?"#EAEAE7":"#343434");
        menu.Resources["TrayBorder"]=contrast?SystemColors.MenuTextBrush:ColorBrush(light?"#DEDEDA":"#3B3B3B");
        // A hidden workspace cannot own keyboard focus. This transparent anchor
        // activates only for the menu and never appears in the taskbar.
        GetCursorPos(out origin);
        anchor.Left=owner.Left;anchor.Top=owner.Top;anchor.Show();anchor.Activate();menu.IsOpen=true;
    }
    private void PositionAbovePointer()
    {
        if(PresentationSource.FromVisual(menu) is not HwndSource source||!GetWindowRect(source.Handle,out var bounds))return;
        // Screen coordinates stay in physical pixels across monitors and DPI levels.
        var area=Forms.Screen.FromPoint(new System.Drawing.Point(origin.X,origin.Y)).WorkingArea;
        int width=bounds.Right-bounds.Left,height=bounds.Bottom-bounds.Top;
        int x=Math.Clamp(origin.X+8,area.Left+8,Math.Max(area.Left+8,area.Right-width-8));
        int y=Math.Clamp(origin.Y-height-10,area.Top+8,Math.Max(area.Top+8,area.Bottom-height-8));
        SetWindowPos(source.Handle,0,x,y,0,0,0x0015);
    }
    public void Dispose(){menu.IsOpen=false;menu.Items.Clear();anchor.Close();}
    [StructLayout(LayoutKind.Sequential)]private struct NativePoint{public int X,Y;}
    [StructLayout(LayoutKind.Sequential)]private struct NativeRect{public int Left,Top,Right,Bottom;}
    [DllImport("user32.dll")]private static extern bool GetCursorPos(out NativePoint point);
    [DllImport("user32.dll")]private static extern bool GetWindowRect(nint window,out NativeRect rect);
    [DllImport("user32.dll")]private static extern bool SetWindowPos(nint window,nint after,int x,int y,int width,int height,uint flags);
}
