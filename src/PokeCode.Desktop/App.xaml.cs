using System.Windows;
namespace PokeCode.Desktop;
public partial class App : Application
{
    // All UI modes and Windows sessions share one machine-wide instance.
    private const string SingleInstanceMutexName = @"Global\SafeCode.Desktop.SingleInstance";
    private System.Threading.Mutex? singleInstance;
    private bool ownsSingleInstance;
    private InstanceActivation? activation;
    protected override async void OnStartup(StartupEventArgs e)
    {
        if(e.Args.Length==2&&e.Args[0]=="--host-bridge-install"){ShutdownMode=ShutdownMode.OnExplicitShutdown;int code=await HostBridgeInstaller.RunAsync(e.Args[1]);Shutdown(code);return;}
        DispatcherUnhandledException += (_, exception) => {
            string dir=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SafeCode");System.IO.Directory.CreateDirectory(dir);
            System.IO.File.WriteAllText(System.IO.Path.Combine(dir,"last-error.txt"),exception.Exception.ToString());
        };
        if (!TryAcquireSingleInstance())
        {
            using var launcher = new InstanceActivation();
            if (await launcher.TryShowAsync()) { Shutdown(); return; }
            // The other instance may have just exited during startup.
            if (!TryAcquireSingleInstance())
            {
                MessageBox.Show("PokeCode 正在运行，暂时无法唤出主窗口。", "PokeCode");
                Shutdown();
                return;
            }
        }
        base.OnStartup(e);
        if(e.Args.Length>=3&&e.Args[0]=="--acceptance")System.IO.File.WriteAllText(e.Args[2]+".stage.log","启动\n");
        ShutdownMode=ShutdownMode.OnLastWindowClose;
        if(e.Args.Length>0&&(e.Args[0].Contains("acceptance")||e.Args[0]=="--ip-manual")){var window=new MainWindow(e.Args);MainWindow=window;window.Show();}
        else if(e.Args.Length==2&&e.Args[0]=="--executor"&&ValidExecutor(e.Args[1]))OpenExecutor(e.Args[1]);
        else ShowExecutorSelector();
        activation = new InstanceActivation();
        activation.Start(() => Dispatcher.BeginInvoke(() =>
        {
            if (!Dispatcher.HasShutdownStarted) ActivateApplication();
        }));
    }
    protected override void OnExit(ExitEventArgs e)
    {
        try
        {
            activation?.Dispose();
            if (ownsSingleInstance) singleInstance?.ReleaseMutex();
        }
        finally
        {
            ownsSingleInstance = false;
            singleInstance?.Dispose();
            singleInstance = null;
            base.OnExit(e);
        }
    }

    private bool TryAcquireSingleInstance()
    {
        try
        {
            singleInstance = new System.Threading.Mutex(false, SingleInstanceMutexName);
            try
            {
                ownsSingleInstance = singleInstance.WaitOne(0);
            }
            catch (System.Threading.AbandonedMutexException)
            {
                // Windows grants ownership when the previous owner exited unexpectedly.
                ownsSingleInstance = true;
            }
        }
        catch (UnauthorizedAccessException)
        {
            // Another Windows account or elevated instance owns the global mutex.
            // Do not bypass it by creating a different lock.
            ownsSingleInstance = false;
        }

        if (!ownsSingleInstance)
        {
            singleInstance?.Dispose();
            singleInstance = null;
        }
        return ownsSingleInstance;
    }
}
