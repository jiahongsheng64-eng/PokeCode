using System.Net.Sockets;
using System.Net.Http;
using System.Security.Authentication;
using System.Security.Cryptography;
using Renci.SshNet.Messages.Transport;
using Renci.SshNet.Common;
using PokeCode.Core;
namespace PokeCode.Desktop;
internal static class ConnectionErrors
{
    public static bool CanRetry(Exception error)
    {
        // Identity/authentication failures require a user decision, even if wrapped
        // by an HTTP or IO exception. Only transient transport/service failures retry.
        for(Exception? cause=error;cause!=null;cause=cause.InnerException)
            if(cause is HostTrustRequiredException or SshAuthenticationException or AuthenticationException or CryptographicException
                ||cause is SshConnectionException {DisconnectReason:DisconnectReason.HostKeyNotVerifiable}
                ||cause.Message.Contains("Host key could not be verified",StringComparison.OrdinalIgnoreCase))return false;
        if(error is HttpRequestException http)
        {
            if(http.HttpRequestError is HttpRequestError.ConfigurationLimitExceeded or HttpRequestError.UserAuthenticationError)return false;
            if(http.HttpRequestError==HttpRequestError.SecureConnectionError)
            {
                for(Exception? cause=http.InnerException;cause!=null;cause=cause.InnerException)
                    if(cause is SocketException or System.IO.IOException)return true;
                return false;
            }
            return http.StatusCode is null||(int)http.StatusCode is 429 or 502 or 503 or 504;
        }
        if(error is SocketException or SshConnectionException or SshOperationTimeoutException or TimeoutException or OperationCanceledException)return true;
        if(error is InvalidOperationException invalid&&invalid.InnerException==null&&
            (invalid.Message.Contains("SSH 连接已断开",StringComparison.Ordinal)||invalid.Message.Contains("SSH 本机通道",StringComparison.Ordinal)||invalid.Message.Contains("SSH 控制连接尚未恢复",StringComparison.Ordinal)))
            return true;
        return (error is System.IO.IOException or InvalidOperationException)&&error.InnerException!=null&&CanRetry(error.InnerException);
    }

    public static string DescribeOperation(Exception error)
    {
        if(error.Message.Contains("Host key could not be verified",StringComparison.OrdinalIgnoreCase))
            return "服务器主机密钥校验失败。请返回登录并重新连接；若提示指纹变化，请先在 VPS 控制台核对，确认后再继续。";
        if(error is WorkbenchSubmissionException)return error.Message;
        if(error is HttpRequestException http)
        {
            var kind=http.HttpRequestError!=HttpRequestError.Unknown?http.HttpRequestError:(http.InnerException is HttpIOException io?io.HttpRequestError:HttpRequestError.Unknown);
            if(kind==HttpRequestError.ResponseEnded)return "与服务器网关的连接提前断开，请稍后重试。";
            if(kind is HttpRequestError.ConnectionError or HttpRequestError.ProxyTunnelError)return "暂时无法连接到服务器网关，请检查连接状态后重试。";
            if(kind==HttpRequestError.SecureConnectionError&&CanRetry(http))return "暂时无法连接到服务器网关，请检查连接状态后重试。";
        }
        return error.Message;
    }
    public static string Describe(Exception error)
    {
        if(error.Message.Contains("Host key could not be verified",StringComparison.OrdinalIgnoreCase))return DescribeOperation(error);
        if(error is UnsupportedOsException)return error.Message;
        if(error is SshAuthenticationException)return "SSH 登录认证失败，请核对用户名和该账户当前的服务器密码。若刚修改过 root 密码，请使用新密码；工作用户密码与 root 密码不同。";
        if(error is SocketException or SshConnectionException or SshOperationTimeoutException or TimeoutException or OperationCanceledException)
            return "服务器连接不上，请检查 IP 地址、用户名或密码，并确认服务器已开机、SSH 端口可以访问。";
        return error.Message;
    }
}
