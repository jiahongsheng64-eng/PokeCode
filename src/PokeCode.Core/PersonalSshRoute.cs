using System.Net;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text.Json;
using Renci.SshNet.Common;
using Renci.SshNet.Messages.Transport;

namespace PokeCode.Core;

public sealed partial class SshSession
{
    // The saved server remains the logical identity. An alternate transport
    // must already be trusted independently under the exact same SSH key.
    private (string Host,string Fingerprint)? TrustedAlternative(ConnectionSettings primary)
    {
        if(!OperatingSystem.IsWindows())return null;
        string file=Path.Combine(AppContext.BaseDirectory,"ssh-fallbacks.json");
        if(!File.Exists(file))return null;
        try
        {
            var routes=JsonSerializer.Deserialize<Dictionary<string,string>>(File.ReadAllText(file));
            if(routes==null||!routes.TryGetValue($"{primary.Host}:{primary.Port}",out var other)||
                !IPAddress.TryParse(other,out var ip)||ip.AddressFamily!=AddressFamily.InterNetwork||
                ip.ToString()!=other||other==primary.Host||IPAddress.IsLoopback(ip))return null;
            var trust=new HostTrustStore(dataDirectory);
            string? pin=trust.Describe(primary.Host,primary.Port,"").PreviousFingerprint;
            return !string.IsNullOrEmpty(pin)&&pin==trust.Describe(other,primary.Port,"").PreviousFingerprint
                ?(other,pin):null;
        }
        catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException){return null;}
    }

    private static bool IsRouteFailure(Exception error)
    {
        bool transient=false;
        for(Exception? e=error;e!=null;e=e.InnerException)
        {
            if(e is SshAuthenticationException or HostTrustRequiredException or AuthenticationException
                or CryptographicException or SshConnectionException {DisconnectReason:DisconnectReason.HostKeyNotVerifiable})
                return false;
            if(e is SocketException or TimeoutException or SshOperationTimeoutException
                or SshConnectionException {DisconnectReason:DisconnectReason.ConnectionLost})transient=true;
        }
        return transient;
    }
}
