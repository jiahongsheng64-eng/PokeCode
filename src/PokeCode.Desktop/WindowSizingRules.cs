namespace PokeCode.Desktop;

internal readonly record struct WindowPixelBounds(int Left,int Top,int Width,int Height);

internal static class WindowSizingRules
{
    internal const double MinimumWidth=720,MinimumHeight=480;
    internal static (double Width,double Height) Minimum(WindowPixelBounds work,uint dpi)
    {
        double scale=Math.Max(1,dpi)/96d;
        return (Math.Max(1,Math.Min(MinimumWidth,work.Width/scale-16)),Math.Max(1,Math.Min(MinimumHeight,work.Height/scale-16)));
    }
    internal static WindowPixelBounds Fit(WindowPixelBounds window,WindowPixelBounds work)
    {
        if(window.Width>0&&window.Height>0&&window.Left>=work.Left&&window.Top>=work.Top&&window.Left+window.Width<=work.Left+work.Width&&window.Top+window.Height<=work.Top+work.Height)return window;
        int margin=work.Width>64&&work.Height>64?8:0;
        int width=Math.Clamp(window.Width,1,Math.Max(1,work.Width-2*margin));
        int height=Math.Clamp(window.Height,1,Math.Max(1,work.Height-2*margin));
        return new(Math.Clamp(window.Left,work.Left+margin,work.Left+work.Width-margin-width),
                   Math.Clamp(window.Top,work.Top+margin,work.Top+work.Height-margin-height),width,height);
    }
    internal static nint PointParameter(int x,int y)=>unchecked((nint)(int)((uint)(ushort)x|((uint)(ushort)y<<16)));
}
