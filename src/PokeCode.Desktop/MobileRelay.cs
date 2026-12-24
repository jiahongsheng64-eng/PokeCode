using Renci.SshNet;
using System.Security.Cryptography;

namespace PokeCode.Desktop;

// A separate SSH transport keeps the mobile relay independent of task and file transfers.
// Both ends are fixed loopback listeners. Neither endpoint comes from the phone.
internal sealed class MobileRelay : IDisposable
{
    private readonly CancellationTokenSource stop=new();
    private readonly Task worker;
    private volatile bool ready;
    internal bool Ready=>ready;
    internal int LocalPort {get;}
    internal string Fingerprint {get;}

    internal MobileRelay(string host,int port,string user,string password,string fingerprint,int localPort)
    {
        if(localPort<1024||localPort>65535||string.IsNullOrEmpty(fingerprint))throw new ArgumentException();
        Fingerprint=fingerprint;
        LocalPort=localPort;
        worker=Task.Run(async ()=>{
            var ct=stop.Token;
            int wait=2;
            while(!ct.IsCancellationRequested)
            {
                try
                {
                    using var ssh=new SshClient(new PasswordConnectionInfo(host,port,user,password)
                        {Timeout=TimeSpan.FromSeconds(12),RetryAttempts=1});
                    ssh.KeepAliveInterval=TimeSpan.FromSeconds(15);
                    ssh.HostKeyReceived+=(_,e)=>e.CanTrust=Fingerprint=="SHA256:"+Convert.ToBase64String(SHA256.HashData(e.HostKey)).TrimEnd('=');
                    await ssh.ConnectAsync(ct);
                    ct.ThrowIfCancellationRequested();
                    using var fwd=new ForwardedPortRemote("127.0.0.1",987,"127.0.0.1",(uint)LocalPort);
                    ssh.AddForwardedPort(fwd);
                    fwd.Start();
                    ready=true;wait=2;
                    while(ssh.IsConnected&&fwd.IsStarted)await Task.Delay(1500,ct);
                }
                catch(OperationCanceledException) when(ct.IsCancellationRequested){break;}
                catch(Exception){ /* temporarily unreachable or refused; never bypass host verification */ }
                finally{ready=false;}
                if(ct.IsCancellationRequested)break;
                try{await Task.Delay(TimeSpan.FromSeconds(wait),ct);}
                catch(OperationCanceledException){break;}
                wait=Math.Min(60,wait*2);
            }
        });
    }
    public void Dispose()
    {
        stop.Cancel();
        _=worker.ContinueWith(_=>stop.Dispose(),TaskScheduler.Default);
    }
}
