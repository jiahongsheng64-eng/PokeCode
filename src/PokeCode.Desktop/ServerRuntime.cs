using PokeCode.Core;
using System.Text.Json;

namespace PokeCode.Desktop;

// A completed operation can run again; simultaneous requests share the same result.
internal sealed class ConnectionOperation<T>
{
    private readonly object sync=new();
    private Task<T>? current;
    internal Task<T>? Current{get{lock(sync)return current;}}
    internal Task<T> Run(Func<Task<T>> action)
    {
        TaskCompletionSource<T> result;
        lock(sync)
        {
            if(current is {IsCompleted:false})return current;
            result=new(TaskCreationOptions.RunContinuationsAsynchronously);current=result.Task;
        }
        _=CompleteAsync(action,result);return result.Task;
    }
    private static async Task CompleteAsync(Func<Task<T>> action,TaskCompletionSource<T> result)
    {
        try{result.TrySetResult(await action());}
        catch(OperationCanceledException error){result.TrySetCanceled(error.CancellationToken);}
        catch(Exception error){result.TrySetException(error);}
    }
}

internal sealed class ServerRuntime(string id)
{
    internal string Id{get;}=id;
    internal SshSession? Session;
    internal DesktopKeyAccess? Access;
    internal string State="disconnected",Message="";
    internal bool Connecting,Automatic,ManuallyDisconnected,Removed;
    internal bool AutoRestore,Retryable;
    internal bool DiagnosticsRunning;
    internal int Failures,EnvironmentOperations,WatchFailures;
    internal long RetryAfter;
    internal CancellationTokenSource? Cancellation;
    internal readonly ConnectionOperation<ServerInfo> SshOperation=new();
    internal readonly ConnectionOperation<object> PersonalOperation=new();
    internal JsonElement? CachedState;
    internal long CachedStateAt;
    internal bool CachedStateHandoff;
    internal long LastAttempt;
    internal int Generation;
    internal Task? WatchTask;
    internal readonly OutputNotificationTracker Notifications=new();
    internal bool TransportConnected=>Session?.IsConnected==true;
    internal bool Ready=>State=="ready"&&TransportConnected&&Access?.Running==true&&Session?.PersonalApiReady==true&&Session.HasHostControl;
    internal bool Busy=>Connecting||SshOperation.Current is {IsCompleted:false}||PersonalOperation.Current is {IsCompleted:false};
}
