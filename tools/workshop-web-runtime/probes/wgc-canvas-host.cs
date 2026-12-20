using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
using System.Drawing;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    const int Width=1920, Height=1080;
    [DllImport("capture-probe.dll", ExactSpelling=true)]
    static extern int OpenProbe(uint pid,int width,int height,out IntPtr state);
    [DllImport("capture-probe.dll", ExactSpelling=true)]
    static extern int ReadProbe(IntPtr state,[Out] byte[] pixels,int bytes,out uint marker,out double wait,out double copy);
    [DllImport("capture-probe.dll", ExactSpelling=true)]
    static extern void CloseProbe(IntPtr state);
    [STAThread] static int Main(string[] args)
    {
        if(args.Length!=1 || !uint.TryParse(args[0],out uint pid) || pid==0 || pid==Environment.ProcessId) return 2;
        Application.SetHighDpiMode(HighDpiMode.DpiUnaware);
        string root=Directory.CreateTempSubdirectory("sombra-shared-canvas-").FullName;
        int code=2;
        try {
            using var form=new Form{ FormBorderStyle=FormBorderStyle.None, ShowInTaskbar=false,
                StartPosition=FormStartPosition.Manual, Location=new Point(-16000,-16000),
                ClientSize=new Size(Width,Height) };
            using var web=new WebView2{ Dock=DockStyle.Fill };
            form.Controls.Add(web);
            form.Shown+=async (_,_)=>{
                try { await Run(root,web,pid); code=0; }
                catch(Exception e) { Console.Error.WriteLine(e.GetType().Name+": "+e.Message); }
                finally {form.Close();}
            };
            Application.Run(form);
        } finally {try {Directory.Delete(root,true);} catch(IOException) {}}
        return code;
    }

    static async Task Run(string root,WebView2 web,uint pid)
    {
        var clock=TimeSpan.FromSeconds(10);
        var environment=await CoreWebView2Environment.CreateAsync(null,root,
            new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-extensions --mute-audio"));
        await web.EnsureCoreWebView2Async(environment);
        var core=web.CoreWebView2;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        bool first=true;
        string? initialUri=null;
        core.NavigationStarting+=(_,args)=>{if(!first || args.Uri!=initialUri) args.Cancel=true;first=false;};
        core.FrameNavigationStarting+=(_,a)=>a.Cancel=true;
        core.NewWindowRequested+=(_,a)=>a.Handled=true;
        core.PermissionRequested+=(_,a)=>{a.State=CoreWebView2PermissionState.Deny;a.Handled=true;};
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=(_,a)=>a.Response=environment.CreateWebResourceResponse(
            new MemoryStream(),403,"Forbidden","Cache-Control: no-store");
        var loaded=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource<int>? ack=null;
        core.NavigationCompleted+=(_,args)=>loaded.TrySetResult(args.IsSuccess && core.Source=="about:blank");
        core.WebMessageReceived+=(_,args)=>{
            if (args.Source!="about:blank" || core.Source!="about:blank" ||
                !int.TryParse(args.WebMessageAsJson,out int ticket)) return;
            ack?.TrySetResult(ticket);
        };
        const string trustedHtml="""
            <!doctype html><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
            <style>body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}
            #glass{position:fixed;left:25%;right:25%;top:40%;bottom:40%;backdrop-filter:blur(20px)}</style>
            <canvas width="1920" height="1080"></canvas><div id="glass"></div>
            <script>
            const c=document.querySelector('canvas'), g=c.getContext('2d');
            chrome.webview.addEventListener('sharedbufferreceived',event=>{
              const data=event.getBuffer();
              if(data.byteLength!==c.width*c.height*4 || !Number.isInteger(event.additionalData))return;
              try {g.putImageData(new ImageData(new Uint8ClampedArray(data),c.width,c.height),0,0);}
              finally {chrome.webview.releaseBuffer(data);}
              requestAnimationFrame(()=>requestAnimationFrame(()=>chrome.webview.postMessage(event.additionalData)));
            });
            </script>
            """;
        initialUri="data:text/html;charset=utf-8;base64,"+Convert.ToBase64String(Encoding.UTF8.GetBytes(trustedHtml));
        core.NavigateToString(trustedHtml);
        if(!await loaded.Task.WaitAsync(clock)) throw new InvalidDataException("Trusted page failed");
        var pixels=new byte[Width*Height*4];
        using var shared=environment.CreateSharedBuffer((ulong)pixels.Length);
        Marshal.ThrowExceptionForHR(OpenProbe(pid,Width,Height,out IntPtr capture));
        try {
            async Task<(double Total,double Wait,double Copy,double Write,double Present,uint Marker)> Frame(int seq)
            {
                long t=Stopwatch.GetTimestamp();
                Marshal.ThrowExceptionForHR(ReadProbe(capture,pixels,pixels.Length,out uint marker,out double wait,out double copy));
                long copied=Stopwatch.GetTimestamp();
                using(var stream=shared.OpenStream()) stream.Write(pixels);
                long posted=Stopwatch.GetTimestamp();
                ack=new(TaskCreationOptions.RunContinuationsAsynchronously);
                core.PostSharedBufferToScript(shared,CoreWebView2SharedBufferAccess.ReadOnly,JsonSerializer.Serialize(seq));
                if(await ack.Task.WaitAsync(clock)!=seq)throw new InvalidDataException("Unexpected acknowledgement");
                long done=Stopwatch.GetTimestamp();
                return (Stopwatch.GetElapsedTime(t,done).TotalMilliseconds,wait,copy,
                    Stopwatch.GetElapsedTime(copied,posted).TotalMilliseconds,
                    Stopwatch.GetElapsedTime(posted,done).TotalMilliseconds,marker);
            }
            async Task<(int Under,int Outside)> Inspect()
            {
                using var buffer=new MemoryStream();
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,buffer).WaitAsync(clock);
                buffer.Position=0;
                using var img=new Bitmap(buffer);
                if(img.Width!=Width || img.Height!=Height) throw new InvalidDataException($"Unexpected canvas extent {img.Width}x{img.Height}");
                int x=img.Width/2+5;
                return (img.GetPixel(x,img.Height/2).R,img.GetPixel(x,img.Height/4).R);
            }
            static double Percentile(IEnumerable<double> values,double p) {
                var ordered=values.Order().ToArray();
                return ordered[(int)Math.Ceiling(p*ordered.Length)-1];
            }

            var results=new List<object>();
            int seq=0;
            // Counterbalance order to reduce warmup and changing system load bias.
            foreach(bool glass in new[]{true,false,false,true}) {
                await core.ExecuteScriptAsync(glass
                    ? "document.querySelector('#glass').style.display='block'"
                    : "document.querySelector('#glass').style.display='none'");
                for(int i=0;i<5;i++) await Frame(++seq);
                long started=Stopwatch.GetTimestamp();
                var samples=new List<(double Total,double Wait,double Copy,double Write,double Present,uint Marker)>();
                for(int i=0;i<72;i++) samples.Add(await Frame(++seq));
                double fps=samples.Count/Stopwatch.GetElapsedTime(started).TotalSeconds;
                var visual=await Inspect();
                if((visual.Outside>8 && visual.Outside<247) ||
                   (glass ? Math.Abs(visual.Under-visual.Outside)<12 || visual.Under<=8 || visual.Under>=247
                          : Math.Abs(visual.Under-visual.Outside)>2))
                    throw new InvalidDataException($"Backdrop mismatch for glass={glass}: {visual}");
                var unique=samples.Select(x=>x.Marker).Distinct().Count();
                if(unique<2)throw new InvalidDataException("Synthetic marker did not change");
                results.Add(new {glass,width=Width,height=Height,fps,count=samples.Count,unique,
                    visual.Under,visual.Outside,
                    total_p50=Percentile(samples.Select(x=>x.Total),.5),
                    total_p95=Percentile(samples.Select(x=>x.Total),.95),
                    wait_p50=Percentile(samples.Select(x=>x.Wait),.5),
                    copy_p50=Percentile(samples.Select(x=>x.Copy),.5),
                    shared_write_p50=Percentile(samples.Select(x=>x.Write),.5),
                    canvas_ack_p50=Percentile(samples.Select(x=>x.Present),.5)});
            }
            Console.WriteLine(JsonSerializer.Serialize(results));
        } finally {CloseProbe(capture);}
    }
}
