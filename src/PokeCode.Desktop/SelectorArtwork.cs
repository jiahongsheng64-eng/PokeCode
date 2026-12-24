using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PokeCode.Desktop;

// Both illustrations share a 3:1 canvas. Keep the wordmark stationary while the
// character layer moves, and anchor the glow to the clasp in each illustration.
internal sealed class SelectorArtwork : Grid
{
    private readonly Grid scene = new() { VerticalAlignment=VerticalAlignment.Top };
    private readonly Image backdrop = new();
    private readonly Image characters = new();
    private readonly TranslateTransform offset = new();
    private readonly Border clasp = new()
    {
        HorizontalAlignment=HorizontalAlignment.Left, VerticalAlignment=VerticalAlignment.Top,
        Background=new RadialGradientBrush
        {
            GradientStops={
                new GradientStop(Color.FromArgb(255,255,255,255),0),
                new GradientStop(Color.FromArgb(212,119,239,255),.28),
                new GradientStop(Color.FromArgb(75,74,205,255),.56),
                new GradientStop(Color.FromArgb(0,74,205,255),1)
            }
        }
    };
    private bool dark;

    internal SelectorArtwork()
    {
        IsHitTestVisible=false;
        ClipToBounds=true;
        scene.OpacityMask=new LinearGradientBrush
        {
            StartPoint=new Point(.5,0), EndPoint=new Point(.5,1),
            GradientStops={
                new GradientStop(Colors.Transparent,0), new GradientStop(Colors.White,.085),
                new GradientStop(Colors.White,.76), new GradientStop(Color.FromArgb(172,255,255,255),.90),
                new GradientStop(Colors.Transparent,1)
            }
        };
        RenderOptions.SetBitmapScalingMode(backdrop,BitmapScalingMode.HighQuality);
        RenderOptions.SetBitmapScalingMode(characters,BitmapScalingMode.HighQuality);
        characters.RenderTransformOrigin=new Point(.5,.5);
        characters.RenderTransform=new TransformGroup
        {
            Children={new ScaleTransform(1.012,1.012),offset}
        };
        scene.Children.Add(backdrop);
        scene.Children.Add(characters);
        scene.Children.Add(clasp);
        Children.Add(scene);
    }

    internal void SetTheme(bool value)
    {
        dark=value;
        string file=dark?"selector-dark.png":"selector-light.png";
        var image=new BitmapImage(new Uri("pack://application:,,,/Artwork/"+file));
        image.Freeze();
        backdrop.Source=characters.Source=image;
        // Feather the transition in the whitespace between the actors and title.
        var mask=new LinearGradientBrush { StartPoint=new Point(0,.5),EndPoint=new Point(1,.5) };
        if(!dark)
        {
            mask.GradientStops.Add(new(Colors.White,.24));
            mask.GradientStops.Add(new(Colors.Transparent,.29));
        }
        mask.GradientStops.Add(new(Colors.Transparent,dark?.43:.71));
        mask.GradientStops.Add(new(Colors.White,dark?.49:.76));
        characters.OpacityMask=mask;
        PositionClasp();
    }

    internal void ArrangeScene(double width,double top)
    {
        scene.Width=width;
        scene.Height=width/3;
        scene.Margin=new Thickness(0,top,0,0);
        PositionClasp();
    }

    private void PositionClasp()
    {
        if(!double.IsFinite(scene.Width))return;
        double size=scene.Width*.065;
        clasp.Width=clasp.Height=size;
        clasp.Margin=new Thickness(scene.Width*(dark?.669:.5)-size/2,
            scene.Height*(dark?.856:.868)-size/2,0,0);
        clasp.RenderTransform=dark?offset:Transform.Identity;
    }

    internal void UpdateMotion(Point pointer,double pulse)
    {
        offset.X=pointer.X*.56;
        offset.Y=pointer.Y*.52;
        clasp.Opacity=.10+.86*pulse;
    }
}
