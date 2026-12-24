using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using PokeCode.Core;

namespace PokeCode.Desktop;

// Personal build: automatic usage and diagnostic reporting are absent.
// Keep diagnostic call sites inert; only explicitly submitted feedback can use HTTP.
internal sealed class ClientServices : IDisposable
{
    private readonly Uri? endpoint;
    private readonly HttpClient http;
    public static string Version=>Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0]??"0.4.17";
    public ClientServices(string directory,HttpMessageHandler? transport=null,bool endpointEnabled=true,string? currentVersion=null)
    {
        http=transport==null?new HttpClient(new HttpClientHandler{AllowAutoRedirect=false}):new HttpClient(transport);
        http.MaxResponseContentBufferSize=1048576;http.Timeout=TimeSpan.FromSeconds(15);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("PokeCode/"+(string.IsNullOrWhiteSpace(currentVersion)?Version:currentVersion));
        string config=Path.Combine(AppContext.BaseDirectory,"service-endpoints.json");
        try{if(endpointEnabled&&File.Exists(config)){using var doc=JsonDocument.Parse(File.ReadAllText(config));if(doc.RootElement.TryGetProperty("feedbackBaseUrl",out var value)&&Uri.TryCreate(value.GetString(),UriKind.Absolute,out var uri)&&uri.Scheme=="https"&&!uri.IsLoopback&&string.IsNullOrEmpty(uri.UserInfo)&&uri.AbsolutePath=="/"&&string.IsNullOrEmpty(uri.Query)&&string.IsNullOrEmpty(uri.Fragment))endpoint=uri;}}catch(IOException){}catch(JsonException){}catch(InvalidOperationException){}
    }
    public object Preferences()=>new{version=Version,enabled=false,confirmed=false,diagnosticsEnabled=false,serviceAvailable=endpoint!=null};
    public bool DiagnosticsAllowed=>false;
    public int DiagnosticGeneration=>0;
    public DiagnosticTrace? BeginDiagnostic(string operation,bool background=false)=>null;
    public string? RecordFailure(DiagnosticTrace trace,Exception error)=>null;
    public Task<T> WithDiagnosticAsync<T>(string operation,Func<Task<T>> run,CancellationToken ct,bool background=false)=>run();
    public Task SendDiagnosticAsync(DiagnosticTrace trace,Exception? error,CancellationToken ct)=>Task.CompletedTask;
    public async Task SendFeedbackAsync(string message,CancellationToken ct)
    {
        if(endpoint==null)throw new InvalidOperationException("反馈服务尚未启用。");
        message=message.Trim();if(message.Length<5||message.Length>4000)throw new ArgumentException("反馈内容须为 5–4000 字。");
        using var response=await http.PostAsJsonAsync(new Uri(endpoint,"v1/feedback"),new{schema=2,eventId=Guid.NewGuid().ToString(),version=Version,message},JsonDefaults.Options,ct);
        if(!response.IsSuccessStatusCode)throw new IOException(response.StatusCode==HttpStatusCode.TooManyRequests?"提交较频繁，请稍后重试。":"反馈暂未送达，请稍后重试。");
    }
    public void Dispose()=>http.Dispose();
}
