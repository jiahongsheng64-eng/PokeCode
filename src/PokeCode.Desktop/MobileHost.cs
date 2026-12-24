using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using QRCoder;

namespace PokeCode.Desktop;

// This listener has no generic RPC route. It only serves the explicitly paired phone.
internal sealed class MobileHost : IDisposable
{
    internal record Pair(string Address, string Server, byte[] Certificate, byte[] DeviceHash, bool Write);
    internal const int Port = 38761;
    internal readonly string Server;
    internal readonly string Address;
    private readonly X509Certificate2 cert;
    private readonly Func<string, JsonElement, Task<object>> call;
    private readonly SemaphoreSlim slots = new(4);
    private readonly object gate = new();
    private readonly DateTime expires = DateTime.UtcNow.AddMinutes(2);
    private readonly string ticket = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
    private string? qr;
    private byte[]? pending;
    private Pair? approved;
    private volatile bool disposed;
    private readonly WebApplication app;
    internal int RelayTarget {get;private set;}
    internal bool Paired {get{lock(gate)return approved!=null;}}
    internal string Preferred => approved?.Address??Address;
    internal static string ResolveAddress(string preferred)
    {
        var available=Addresses().ToArray();
        if(available.Contains(preferred))return preferred;
        // Do not move an explicitly VPN-only pairing onto a different network.
        if(preferred.StartsWith("100.",StringComparison.Ordinal))return "";
        return NetworkInterface.GetAllNetworkInterfaces()
            .Where(n=>n.OperationalStatus==OperationalStatus.Up &&
                n.NetworkInterfaceType is NetworkInterfaceType.Wireless80211 or NetworkInterfaceType.Ethernet &&
                n.GetIPProperties().GatewayAddresses.Any(g=>g.Address.AddressFamily==System.Net.Sockets.AddressFamily.InterNetwork))
            .OrderBy(n=>n.NetworkInterfaceType==NetworkInterfaceType.Wireless80211?0:1)
            .SelectMany(n=>n.GetIPProperties().UnicastAddresses)
            .Select(a=>a.Address.ToString()).FirstOrDefault(a=>available.Contains(a)&&!a.StartsWith("100.",StringComparison.Ordinal))??"";
    }

    internal static bool Private(IPAddress ip)
    {
        byte[] b=ip.GetAddressBytes();
        return b.Length==4 && (b[0]==10 || b[0]==192 && b[1]==168 || b[0]==172 && b[1] is >=16 and <=31 ||
            b[0]==100 && b[1] is >=64 and <=127);
    }

    internal static IEnumerable<string> Addresses() => NetworkInterface.GetAllNetworkInterfaces()
        .Where(n=>n.OperationalStatus==OperationalStatus.Up)
        .OrderBy(n=>n.NetworkInterfaceType==NetworkInterfaceType.Wireless80211?0:n.Name.Contains("Tailscale")?1:2)
        .SelectMany(n=>n.GetIPProperties().UnicastAddresses)
        .Where(x=>Private(x.Address)).Select(x=>x.Address.ToString()).Distinct();

    internal MobileHost(string ip,string server,Func<string,JsonElement,Task<object>> callback,Pair? saved=null)
    {
        if(ip!="127.0.0.1"&&!(saved!=null&&ip=="")&&!Addresses().Contains(ip))throw new InvalidOperationException("请选择本机可用的局域网或 Tailscale 地址。");
        Address=ip;Server=server;call=callback;
        if(saved==null)
        {
            using var key=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var request=new CertificateRequest("CN=PokeCode Mobile",key,HashAlgorithmName.SHA256);
            var san=new SubjectAlternativeNameBuilder();
            san.AddIpAddress(IPAddress.Parse(ip)); request.CertificateExtensions.Add(san.Build());
            request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false,false,0,true));
            // Schannel needs a user key container. The default import releases it with the certificate.
            using var generated=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5),DateTimeOffset.UtcNow.AddYears(2));
            cert=X509CertificateLoader.LoadPkcs12(generated.Export(X509ContentType.Pkcs12),null,X509KeyStorageFlags.Exportable);
            var pin=cert.GetCertHashString(HashAlgorithmName.SHA256);
            using var code=QRCodeGenerator.GenerateQrCode($"SC1:{ip}:{Port}:{pin}:{ticket}",QRCodeGenerator.ECCLevel.M);
            using var png=new PngByteQRCode(code);
            qr=Convert.ToBase64String(png.GetGraphic(6));
        }
        else
        {
            if(saved.Server!=server)throw new InvalidOperationException("配对服务器已改变。");
            cert=X509CertificateLoader.LoadPkcs12(saved.Certificate,null);
            approved=saved;
        }
        var builder=WebApplication.CreateEmptyBuilder(new WebApplicationOptions{ApplicationName=typeof(MobileHost).Assembly.GetName().Name});
        builder.WebHost.UseKestrelCore().UseKestrelHttpsConfiguration().UseKestrel(o=>{
            o.AddServerHeader=false;
            o.Limits.MaxRequestBodySize=65536;
            o.Limits.MaxConcurrentConnections=16;
            o.Limits.RequestHeadersTimeout=TimeSpan.FromSeconds(6);
            o.Limits.KeepAliveTimeout=TimeSpan.FromSeconds(15);
            void Endpoint(ListenOptions e)
            {
                e.Protocols=HttpProtocols.Http1;
                e.UseHttps(tls=>{tls.ServerCertificate=cert;tls.HandshakeTimeout=TimeSpan.FromSeconds(8);});
            }
            if(ip.Length>0)o.Listen(IPAddress.Parse(ip),Port,Endpoint);
            o.Listen(IPAddress.Loopback,0,Endpoint);
        });
        app=builder.Build();
        app.Run(Serve);
    }
    internal async Task StartAsync(CancellationToken token)
    {
        await app.StartAsync(token);
        RelayTarget=app.Urls.Select(x=>new Uri(x)).Single(x=>x.IsLoopback&&x.Port!=Port).Port;
    }
    internal object Status()
    {
        lock(gate)
        {
            bool expired=approved==null && DateTime.UtcNow>=expires;
            return new {address=Address,paired=approved!=null,write=approved?.Write==true,expired,
                image=expired||pending!=null?null:qr,
                code=expired||pending==null?null:Convert.ToHexString(pending)[..8]};
        }
    }
    internal void Approve(string code,bool write,Action<Pair> persist)
    {
        lock(gate)
        {
            if(disposed||pending==null||DateTime.UtcNow>=expires||code!=Convert.ToHexString(pending)[..8])
                throw new InvalidOperationException("配对请求已失效。");
            var pair=new Pair(Address,Server,cert.Export(X509ContentType.Pkcs12),pending,write);
            persist(pair);
            approved=pair;pending=null;qr=null;
        }
    }
    internal bool Permits(bool mutation)
    {
        lock(gate)return !disposed && approved!=null && (!mutation||approved.Write);
    }
    internal async Task StopAsync()
    {
        lock(gate){if(disposed)return;disposed=true;pending=null;approved=null;qr=null;}
        await ShutdownAsync();
    }
    private async Task Serve(HttpContext ctx)
    {
        var req=ctx.Request;
        ctx.Response.Headers.CacheControl="no-store";
        bool relay=ctx.Connection.LocalPort!=Port;
        if(disposed || req.Method!="POST" || req.Path!="/v1" || req.QueryString.HasValue ||
           (relay ? !Paired||req.Host.Port!=38762||!IPAddress.TryParse(req.Host.Host,out _)
                  : req.Host.Value!=$"{Address}:{Port}") || req.Headers.ContainsKey("Origin") || !req.HasJsonContentType() ||
           ctx.Connection.RemoteIpAddress is not {} ip || !(Private(ip)||IPAddress.IsLoopback(ip)) || req.ContentLength is not (>0 and <=65536))
        {ctx.Response.StatusCode=403;return;}
        if(!slots.Wait(0)){ctx.Response.StatusCode=429;return;}
        try
        {
            string auth=req.Headers.Authorization.ToString();
            if(auth.Length!=71 || !auth.StartsWith("Bearer ",StringComparison.Ordinal)) {ctx.Response.StatusCode=401;return;}
            var hash=SHA256.HashData(Encoding.ASCII.GetBytes(auth[7..]));
            lock(gate)
            {
                if(approved!=null&&!CryptographicOperations.FixedTimeEquals(approved.DeviceHash,hash))
                {ctx.Response.StatusCode=401;return;}
            }
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            deadline.CancelAfter(TimeSpan.FromSeconds(10));
            using var doc=await JsonDocument.ParseAsync(req.Body,new JsonDocumentOptions{MaxDepth=10},deadline.Token);
            var body=doc.RootElement;
            string op=body.GetProperty("op").GetString()??"";
            object answer;
            lock(gate)
            {
                if(disposed){ctx.Response.StatusCode=410;return;}
                if(approved==null)
                {
                    if(op!="pair" || DateTime.UtcNow>=expires ||
                       !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(body.GetProperty("ticket").GetString()??""),Encoding.ASCII.GetBytes(ticket)) ||
                       pending!=null && !CryptographicOperations.FixedTimeEquals(pending,hash)){ctx.Response.StatusCode=401;return;}
                    pending=hash;
                }
                else if(!CryptographicOperations.FixedTimeEquals(approved.DeviceHash,hash)){ctx.Response.StatusCode=401;return;}
                if(op!="pair" && !Permits(op is "turn" or "stop" or "create")){ctx.Response.StatusCode=403;return;}
                answer=new {paired=approved!=null,write=approved?.Write==true};
            }
            if(op=="routes")
            {
                answer=new {address=Address,via=relay?"relay":"lan"};
            }
            else if(op!="pair")
            {
                if(op is not ("state" or "events" or "turn" or "stop" or "create" or "receipt"))
                {ctx.Response.StatusCode=403;return;}
                ctx.RequestAborted.ThrowIfCancellationRequested();
                answer=await call(op,body);
                if(disposed)return;
            }
            await ctx.Response.WriteAsJsonAsync(answer,ctx.RequestAborted);
        }
        catch(OperationCanceledException){if(!ctx.Response.HasStarted)ctx.Response.StatusCode=408;}
        catch(Exception e)
        {
            if(!ctx.Response.HasStarted)ctx.Response.StatusCode=e is JsonException or KeyNotFoundException or FormatException?400:503;
        }
        finally{slots.Release();}
    }
    public void Dispose()=>_=StopAsync();
    private async Task ShutdownAsync()
    {
        try{await app.StopAsync(TimeSpan.FromSeconds(2));await app.DisposeAsync();}
        catch(Exception){ /* The desktop may already be shutting down. */ }
        finally{cert.Dispose();}
    }
}
