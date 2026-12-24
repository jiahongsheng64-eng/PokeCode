using System.IO;
using System.Media;

namespace PokeCode.Desktop;

internal sealed class OutputNotificationSound:IDisposable
{
    private Stream? stream;
    private SoundPlayer? player;
    private long lastPlayed;
    internal void Play()
    {
        // One short cue per displayed reminder; rapid dismissals must not stack sounds.
        long now=Environment.TickCount64;if(lastPlayed!=0&&now-lastPlayed<1500)return;
        try
        {
            if(player==null)
            {
                stream=typeof(OutputNotificationSound).Assembly.GetManifestResourceStream("PokeCode.Desktop.Sounds.TaskNotification.wav");
                if(stream==null)return;
                player=new SoundPlayer(stream);player.Load();
            }
            player.Play();lastPlayed=now;
        }
        catch(Exception error)when(error is IOException or TimeoutException or InvalidOperationException){System.Diagnostics.Debug.WriteLine(error.Message);}
    }
    internal void Stop()=>player?.Stop();
    public void Dispose(){player?.Stop();player?.Dispose();stream?.Dispose();}
}
