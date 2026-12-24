using System.ComponentModel;
using System.Diagnostics;
using System.Windows;
using System.Windows.Media;

namespace PokeCode.Desktop;

// Native decoration: no WebView, network, input target, or per-frame allocations.
internal sealed class SelectorMotion(Func<bool> allowed) : FrameworkElement, IDisposable
{
    private sealed class Particle
    {
        internal double X,Y,Vx,Vy,Bx,By,Depth,Size,Phase,Alpha,Magnet;
        internal int Tone;
    }
    private readonly List<Particle> particles=[];
    private readonly Random random=new();
    private readonly Brush[] brushes=new Brush[3];
    private Window? owner;
    private bool rendering,disposed,dark,selecting;
    private Point pointer,targetPointer,target;
    private bool hasTarget;
    private long previous,selectionAt;
    internal Action<Point,double>? SceneFrame { get; set; }
    internal long Frames{get;private set;}
    internal SelectorMotion():this(()=>SystemParameters.ClientAreaAnimation&&!SystemParameters.HighContrast){}
    protected override void OnInitialized(EventArgs e)
    {
        base.OnInitialized(e);IsHitTestVisible=false;Focusable=false;
        SetTheme(false);
        Loaded+=(_,_)=>{owner=Window.GetWindow(this);if(owner!=null)owner.StateChanged+=OwnerChanged;Refresh();};
        Unloaded+=(_,_)=>Dispose();IsVisibleChanged+=(_,_)=>Refresh();SizeChanged+=(_,_)=>Seed();
        SystemParameters.StaticPropertyChanged+=ParametersChanged;
    }
    private void OwnerChanged(object? sender,EventArgs e)=>Refresh();
    private void ParametersChanged(object? sender,PropertyChangedEventArgs e)=>Dispatcher.InvokeAsync(Refresh);
    internal void Refresh()
    {
        if(disposed)return;
        bool run=IsLoaded&&IsVisible&&owner?.WindowState!=WindowState.Minimized&&allowed();
        if(run&&!rendering){previous=Stopwatch.GetTimestamp();CompositionTarget.Rendering+=Frame;rendering=true;}
        else if(!run&&rendering){CompositionTarget.Rendering-=Frame;rendering=false;pointer=targetPointer=default;SceneFrame?.Invoke(default,0);InvalidateVisual();}
    }
    internal void SetTheme(bool value)
    {
        dark=value;
        var colors=dark?new[]{Color.FromRgb(236,153,123),Color.FromRgb(132,166,221),Color.FromRgb(220,215,205)}:new[]{Color.FromRgb(179,107,77),Color.FromRgb(80,110,160),Color.FromRgb(108,102,95)};
        for(int i=0;i<3;i++){var c=colors[i];var b=new RadialGradientBrush();b.GradientStops.Add(new(Color.FromArgb(210,c.R,c.G,c.B),0));b.GradientStops.Add(new(Color.FromArgb(110,c.R,c.G,c.B),.16));b.GradientStops.Add(new(Color.FromArgb(22,c.R,c.G,c.B),.42));b.GradientStops.Add(new(Colors.Transparent,1));b.Freeze();brushes[i]=b;}
        InvalidateVisual();
    }
    internal void Pointer(Point p)
    {
        // A captured pointer can leave the window during a drag.
        double x=Math.Clamp(p.X/Math.Max(1,ActualWidth),0,1);
        double y=Math.Clamp(p.Y/Math.Max(1,ActualHeight),0,1);
        targetPointer=new((2*x-1)*7,(2*y-1)*5);
    }
    internal void Target(Point? p,bool selected=false){hasTarget=p.HasValue;target=p??default;selecting=selected;selectionAt=Stopwatch.GetTimestamp();}
    private void Seed()
    {
        particles.Clear();if(ActualWidth<=0||ActualHeight<=0)return;
        int count=Math.Clamp((int)(ActualWidth*ActualHeight/18000),32,68);
        for(int i=0;i<count;i++){
            double depth=.25+random.NextDouble()*.75,x=random.NextDouble()*ActualWidth,speed=1.2+depth*2.4;
            double vx=(random.NextDouble()-.5)*speed,vy=(random.NextDouble()-.5)*speed*.7-.12;
            particles.Add(new(){X=x,Y=random.NextDouble()*ActualHeight,Depth=depth,Size=5+depth*7,Alpha=.18+random.NextDouble()*.34,Phase=random.NextDouble()*Math.PI*2,Magnet=random.NextDouble(),Tone=random.NextDouble()<.68?(x<ActualWidth*.43?0:x>ActualWidth*.57?1:2):2,Vx=vx,Vy=vy,Bx=vx,By=vy});
        }
    }
    private void Frame(object? sender,EventArgs e)
    {
        if(!allowed()){Refresh();return;}
        long now=Stopwatch.GetTimestamp();double dt=Math.Min(.04,Stopwatch.GetElapsedTime(previous,now).TotalSeconds);
        if(dt<1d/32)return;previous=now;Frames++;
        pointer=new(pointer.X+(targetPointer.X-pointer.X)*.1,pointer.Y+(targetPointer.Y-pointer.Y)*.1);
        // Share the particle clock, including its reduced-motion and minimize handling.
        double pulse=.5-.5*Math.Cos(now*(Math.PI*2/3.6/Stopwatch.Frequency));
        SceneFrame?.Invoke(pointer,pulse);
        double selectionSeconds=Stopwatch.GetElapsedTime(selectionAt,now).TotalSeconds;
        foreach(var p in particles){
            p.Vx+=(p.Bx-p.Vx)*dt*.3;p.Vy+=(p.By-p.Vy)*dt*.3;
            if(hasTarget&&p.Magnet<(selecting?.62:.34)){
                double dx=target.X-p.X,dy=target.Y-p.Y,distance=Math.Max(1,Math.Sqrt(dx*dx+dy*dy));
                if(selecting&&selectionSeconds<.43){double strength=2.8*(1-Math.Clamp(selectionSeconds/.43,0,1))+.45;p.Vx+=dx*dt*strength;p.Vy+=dy*dt*strength;}
                else if(distance<310){double influence=1-distance/310,radial=(distance-210)*.55*influence;p.Vx+=(dx/distance*radial-dy/distance*.42*influence)*dt;p.Vy+=(dy/distance*radial+dx/distance*.42*influence)*dt;}
            }
            double limit=selecting?240:24;p.Vx=Math.Clamp(p.Vx,-limit,limit);p.Vy=Math.Clamp(p.Vy,-limit,limit);p.X+=p.Vx*dt;p.Y+=p.Vy*dt;
            if(p.X< -30)p.X=ActualWidth+30;else if(p.X>ActualWidth+30)p.X=-30;
            if(p.Y< -30)p.Y=ActualHeight+30;else if(p.Y>ActualHeight+30)p.Y=-30;
        }
        InvalidateVisual();
    }
    protected override void OnRender(DrawingContext dc)
    {
        if(!allowed())return;
        double seconds=Stopwatch.GetTimestamp()/(double)Stopwatch.Frequency;
        foreach(var p in particles){dc.PushOpacity(p.Alpha*(.76+Math.Sin(seconds*.55+p.Phase)*.24)*(dark?.58:.34));dc.DrawEllipse(brushes[p.Tone],null,new Point(p.X+pointer.X*p.Depth,p.Y+pointer.Y*p.Depth),p.Size/2,p.Size/2);dc.Pop();}
    }
    public void Dispose(){if(disposed)return;disposed=true;SceneFrame=null;if(rendering)CompositionTarget.Rendering-=Frame;rendering=false;if(owner!=null)owner.StateChanged-=OwnerChanged;SystemParameters.StaticPropertyChanged-=ParametersChanged;}
}
