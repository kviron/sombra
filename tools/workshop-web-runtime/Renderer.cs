using System.Diagnostics;
using System.Globalization;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Renderer
{
    const string ContentPolicy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https://sombra-wallpaper.invalid; " +
        "style-src 'unsafe-inline' https://sombra-wallpaper.invalid; img-src https://sombra-wallpaper.invalid data:; " +
        "connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
    internal static int Run(string work,int width,int height)
    {
        string sid=Isolation.CheckToken((uint)Environment.ProcessId);
        Package package=new(Package.ReadBounded(Path.Combine(work,"package.bin")));
        Application.SetHighDpiMode(HighDpiMode.DpiUnaware);
        using var form=new Form{ FormBorderStyle=FormBorderStyle.None, ShowInTaskbar=false, StartPosition=FormStartPosition.Manual,
            Location=new Point(-16000,-16000), ClientSize=new Size(width,height) };
        using var view=new WebView2{Location=Point.Empty,Size=new Size(width,height)};
        form.Controls.Add(view);
        bool ran=false;
        form.Shown+=async (_,_) => {
            if (ran) return;
            ran=true;
            try { await RunViewAsync(work,sid,package,view,width,height); } catch { }
            finally { form.Close(); }
        };
        Application.Run(form);
        return 2;
    }

    static async Task RunViewAsync(string work,string sid,Package pack,WebView2 view,int width,int height)
    {
        var options=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-extensions --mute-audio --no-first-run");
        var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(work,"profile"),options);
        await view.EnsureCoreWebView2Async(environment);
        var core=view.CoreWebView2;
        uint browser=core.BrowserProcessId;
        Isolation.Require(Isolation.CheckToken(browser)==sid);
        var settings=core.Settings;
        settings.IsWebMessageEnabled=false;
        settings.AreHostObjectsAllowed=false;
        settings.AreDevToolsEnabled=false;
        settings.AreDefaultScriptDialogsEnabled=false;
        settings.AreDefaultContextMenusEnabled=false;
        settings.IsStatusBarEnabled=false;
        settings.IsBuiltInErrorPageEnabled=false;
        core.IsMuted=true;
        bool started=false, failed=false;
        var ready=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        core.NavigationStarting+=(_,args)=>{
            if (!started && args.Uri==Package.Entry) started=true;
            else args.Cancel=true;
        };
        core.FrameNavigationStarting+=(_,args)=>args.Cancel=true;
        core.NewWindowRequested+=(_,args)=>args.Handled=true;
        core.DownloadStarting+=(_,args)=>{args.Cancel=true;args.Handled=true;};
        core.PermissionRequested+=(_,args)=>{args.State=CoreWebView2PermissionState.Deny;args.SavesInProfile=false;args.Handled=true;};
        core.LaunchingExternalUriScheme+=(_,args)=>args.Cancel=true;
        core.BasicAuthenticationRequested+=(_,args)=>args.Cancel=true;
        core.ServerCertificateErrorDetected+=(_,args)=>args.Action=CoreWebView2ServerCertificateErrorAction.Cancel;
        core.ProcessFailed+=(_,_)=>{failed=true;ready.TrySetResult(false);};
        core.NavigationCompleted+=(_,args)=>{if(started && core.Source==Package.Entry)ready.TrySetResult(args.IsSuccess);};
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=(_,args)=>{
            if (args.Request.Method=="GET" && pack.Items.TryGetValue(args.Request.Uri,out var asset)) {
                string headers="Content-Type: "+asset.Mime+"\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nAccess-Control-Allow-Origin: null";
                if (args.Request.Uri==Package.Entry) headers+="\r\nContent-Security-Policy: "+ContentPolicy+"\r\nPermissions-Policy: microphone=(), camera=(), geolocation=(), display-capture=(), usb=(), serial=(), payment=()";
                args.Response=environment.CreateWebResourceResponse(new MemoryStream(asset.Bytes,false),200,"OK",headers);
            } else args.Response=environment.CreateWebResourceResponse(new MemoryStream(),403,"Forbidden","Cache-Control: no-store");
        };
        void Record(string name) {
            var processes=environment.GetProcessInfos().Select(p=>(uint)p.ProcessId).Append(browser).Distinct().Order().ToArray();
            Program.Put(work,name,Encoding.ASCII.GetBytes(string.Join('\n',processes)));
        }
        Record("ready.proof");
        var clock=Stopwatch.StartNew();
        while (!File.Exists(Path.Combine(work,"approved")) && clock.Elapsed<Program.Deadline) await Task.Delay(20);
        Isolation.Require(File.Exists(Path.Combine(work,"approved")));
        core.Navigate(Package.Entry);
        Isolation.Require(await ready.Task.WaitAsync(Program.Deadline));
        await Task.Delay(35);
        long seq=0;
        byte[]? last=null;
        while (!failed) {
            var line=Program.TryGet(work,"command.txt",64);
            if (line is null || !line.StartsWith((seq+1).ToString(CultureInfo.InvariantCulture)+" ",StringComparison.Ordinal)) {
                await Task.Delay(15); continue;
            }
            seq++;
            string command=line[(line.IndexOf(' ')+1)..];
            switch(command) {
                case "frame":
                    if (!core.IsSuspended) {
                        using var pixels=new CappedMemoryStream(Frame.Bound(width,height));
                        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,pixels).WaitAsync(Program.Deadline);
                        last=pixels.ToArray();
                        Frame.Validate(last,width,height);
                    }
                    Program.Put(work,"frame.png",last??throw new InvalidDataException());
                    break;
                case "pause":
                    view.Visible=false;
                    Isolation.Require(await core.TrySuspendAsync().WaitAsync(Program.Deadline) && core.IsSuspended);
                    break;
                case "resume":
                    core.Resume(); view.Visible=true;
                    break;
                default: throw new InvalidDataException();
            }
            Isolation.Require(!failed && core.Source==Package.Entry);
            Record("processes.txt");
            Program.Put(work,"ack.txt",Encoding.ASCII.GetBytes(seq.ToString(CultureInfo.InvariantCulture)));
        }
    }

    sealed class CappedMemoryStream(int max) : MemoryStream {
        void Check(int count) { if (Position+count>max) throw new IOException(); }
        public override void Write(byte[] buffer,int offset,int count) { Check(count);base.Write(buffer,offset,count); }
        public override void Write(ReadOnlySpan<byte> buffer) { Check(buffer.Length);base.Write(buffer); }
        public override void WriteByte(byte value) { Check(1);base.WriteByte(value); }
        public override void SetLength(long value) { if(value>max) throw new IOException();base.SetLength(value); }
    }
}
