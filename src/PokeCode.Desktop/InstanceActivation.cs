using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

namespace PokeCode.Desktop;

// This local channel can only request that the existing window be shown.
internal sealed class InstanceActivation : IDisposable
{
    private const byte ShowWindow = 1;
    private readonly SecurityIdentifier user;
    private readonly uint sessionId;
    private readonly string pipeName;
    private readonly CancellationTokenSource stopping = new();

    internal InstanceActivation()
    {
        using var identity = WindowsIdentity.GetCurrent();
        using var process = Process.GetCurrentProcess();
        user = identity.User ?? throw new InvalidOperationException("Cannot determine the current Windows user.");
        sessionId = (uint)process.SessionId;
        pipeName = $"SafeCode.Desktop.ShowWindow.{sessionId}.{user.Value}";
    }

    internal void Start(Action showWindow) => _ = ListenAsync(showWindow, stopping.Token);

    private async Task ListenAsync(Action showWindow, CancellationToken cancellation)
    {
        var access = new PipeSecurity();
        access.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        access.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
        access.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
        try
        {
            using var server = NamedPipeServerStreamAcl.Create(pipeName, PipeDirection.In, 1,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.FirstPipeInstance, 64, 0, access);
            var request = new byte[1];
            while (!cancellation.IsCancellationRequested)
            {
                await server.WaitForConnectionAsync(cancellation).ConfigureAwait(false);
                try
                {
                    // An abandoned connection must not prevent the next launcher from signalling.
                    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
                    deadline.CancelAfter(TimeSpan.FromSeconds(1));
                    if (GetNamedPipeClientSessionId(server.SafePipeHandle, out uint clientSession) && clientSession == sessionId &&
                        await server.ReadAsync(request, deadline.Token).ConfigureAwait(false) == 1 && request[0] == ShowWindow)
                        showWindow();
                }
                catch (OperationCanceledException) when (!cancellation.IsCancellationRequested) { }
                catch (IOException) { }
                finally { if (server.IsConnected) server.Disconnect(); }
            }
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // Keep the tray available if the local activation channel cannot start.
            Trace.TraceWarning("PokeCode window activation unavailable: {0}", error.Message);
        }
    }

    internal async Task<bool> TryShowAsync()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        try
        {
            using var client = new NamedPipeClientStream(".", pipeName, PipeDirection.Out,
                PipeOptions.Asynchronous, TokenImpersonationLevel.Anonymous);
            await client.ConnectAsync(deadline.Token).ConfigureAwait(false);
            if (!GetNamedPipeServerProcessId(client.SafePipeHandle, out uint pid)) return false;
            AllowSetForegroundWindow(pid);
            await client.WriteAsync(new byte[] { ShowWindow }, deadline.Token).ConfigureAwait(false);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or OperationCanceledException)
        {
            return false;
        }
    }

    public void Dispose()
    {
        stopping.Cancel();
        stopping.Dispose();
    }

    [DllImport("kernel32.dll")]
    private static extern bool GetNamedPipeClientSessionId(SafePipeHandle pipe, out uint id);

    [DllImport("kernel32.dll")]
    private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint id);

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(uint processId);
}
