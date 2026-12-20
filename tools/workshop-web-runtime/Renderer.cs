using System.Runtime.InteropServices;
using System.Text.Json;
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
    internal static int Run(string work,int width,int height,Stream input,Stream output,Stream spectrum,Stream interest,Stream media,Stream mediaInterest)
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
            try { await RunViewAsync(work,sid,package,view,form.Handle,width,height,input,output,spectrum,interest,media,mediaInterest); } catch { }
            finally { form.Close(); }
        };
        Application.Run(form);
        return 2;
    }

    static async Task RunViewAsync(string work,string sid,Package pack,WebView2 view,nint hostWindow,int width,int height,Stream input,Stream output,Stream spectrum,Stream interest,Stream media,Stream mediaInterest)
    {
        var options=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-extensions --mute-audio --no-first-run");
        var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(work,"profile"),options);
        await view.EnsureCoreWebView2Async(environment);
        var core=view.CoreWebView2;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(BundledImageCors.Script(pack));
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
        void Record() {
            var processes=environment.GetProcessInfos().Select(p=>p.ProcessId).Append(checked((int)browser)).Distinct().Order().ToArray();
            Program.WriteNumber(output,processes.Length);
            foreach(int process in processes) Program.WriteNumber(output,process);
        }
        Record();
        Isolation.Require(await Task.Run(input.ReadByte).WaitAsync(Program.Deadline)==1);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(RendererAudio.Init);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(RendererMedia.Init);
        if (pack.PropertyDefaultsScript is { } defaults)
            await core.AddScriptToExecuteOnDocumentCreatedAsync(defaults);
        core.Navigate(Package.Entry);
        Isolation.Require(await ready.Task.WaitAsync(Program.Deadline));
        await Task.Delay(35);
        using var audioLifetime=new CancellationTokenSource();
        _=RendererAudio.Pump(core,spectrum,interest,audioLifetime.Token);
        _=RendererMedia.Pump(core,media,mediaInterest,audioLifetime.Token);
        try {
            byte[]? last=null;
            bool useFastCapture=true;
            while (!failed) {
                int command=await Task.Run(input.ReadByte);
                if(command<0) return;
                switch(command) {
                    case 2:
                    case 5:
                    case 7:
                    case 8:
                    case 9:
                        if (command is 5 or 7 or 8 or 9) {
                            int x=Program.ReadNumber(input), y=Program.ReadNumber(input);
                            Isolation.Require(Program.BoundedPointer(x,y));
                            if (!core.IsSuspended) await SendPointer(core,x,y,command is 8 or 9);
                        }
                        if (command is 7 or 9) break;
                        if (!core.IsSuspended) {
                            if (useFastCapture) {
                                try { last=await CaptureFast(core,width,height); }
                                catch (Exception ex) when (ex is COMException or InvalidDataException or JsonException or FormatException or InvalidOperationException) {
                                    // Older engines or different DPI geometry must keep the original appearance.
                                    useFastCapture=false;
                                }
                            }
                            if (!useFastCapture) {
                                using var pixels=new CappedMemoryStream(Frame.Bound(width,height));
                                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,pixels).WaitAsync(Program.Deadline);
                                last=pixels.ToArray();
                                Frame.Validate(last,width,height);
                            }
                        }
                        Isolation.Require(last is not null);
                        break;
                    case 3:
                        await RendererMedia.Clear(core);
                        view.Visible=false;
                        Isolation.Require(await core.TrySuspendAsync().WaitAsync(Program.Deadline) && core.IsSuspended);
                        break;
                    case 4:
                        core.Resume(); view.Visible=true;
                        await RendererAudio.Clear(core);
                        await RendererMedia.Clear(core);
                        break;
                    case 6: break;
                    default: throw new InvalidDataException();
                }
                Isolation.Require(!failed && core.Source==Package.Entry);
                output.WriteByte((byte)command);
                Record();
                if(command==6) Program.WriteLong(output,hostWindow.ToInt64());
                if(command is 2 or 5 or 8) {
                    Program.WriteNumber(output,last!.Length);
                    output.Write(last);
                }
            }
        } finally { await audioLifetime.CancelAsync(); }
    }

    // Trusted renderer-only call with fixed parameters. The page has no CDP or host bridge.
    // PNG dimensions and size must match the existing transport contract.
    static async Task<byte[]> CaptureFast(CoreWebView2 core,int width,int height)
    {
        const string args="""{"format":"png","optimizeForSpeed":true,"fromSurface":true,"captureBeyondViewport":false}""";
        long encodedBound=((Frame.Bound(width,height)+2L)/3)*4;
        string json=await core.CallDevToolsProtocolMethodAsync("Page.captureScreenshot",args).WaitAsync(Program.Deadline);
        if (json.Length>encodedBound+64) throw new InvalidDataException();
        using var doc=JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind!=JsonValueKind.Object ||
            !doc.RootElement.TryGetProperty("data",out var field) || field.ValueKind!=JsonValueKind.String)
            throw new InvalidDataException();
        string data=field.GetString()!;
        if (data.Length>encodedBound) throw new InvalidDataException();
        byte[] png=Convert.FromBase64String(data);
        Frame.Validate(png,width,height);
        return png;
    }

    // Fixed synthetic DOM input only: movement and a complete primary click.
    // No focus, physical screen position, native input, or route back to Sombra.
    static Task<string> SendPointer(CoreWebView2 core,int x,int y,bool click) => core.ExecuteScriptAsync(FormattableString.Invariant($$"""
        (()=>{
            const clientX=Math.round({{x}}*Math.max(0,innerWidth-1)/1023), clientY=Math.round({{y}}*Math.max(0,innerHeight-1)/1023);
            const target=document.elementFromPoint(clientX,clientY) || document.documentElement;
            const movement={clientX,clientY,bubbles:true,composed:true,buttons:0};
            const primary={pointerId:1,pointerType:'mouse',isPrimary:true};
            if ({{(click ? "true" : "false")}}) {
                const down={...movement,button:0,buttons:1,detail:1}, up={...movement,button:0,detail:1};
                target.dispatchEvent(new PointerEvent('pointerdown',{...down,...primary}));
                target.dispatchEvent(new MouseEvent('mousedown',down));
                target.dispatchEvent(new PointerEvent('pointerup',{...up,...primary}));
                target.dispatchEvent(new MouseEvent('mouseup',up));
                target.dispatchEvent(new PointerEvent('click',{...up,...primary}));
            } else {
                target.dispatchEvent(new PointerEvent('pointermove',{...movement,...primary}));
                target.dispatchEvent(new MouseEvent('mousemove',movement));
            }
        })()
        """)).WaitAsync(Program.Deadline);

    sealed class CappedMemoryStream(int max) : MemoryStream {
        void Check(int count) { if (Position+count>max) throw new IOException(); }
        public override void Write(byte[] buffer,int offset,int count) { Check(count);base.Write(buffer,offset,count); }
        public override void Write(ReadOnlySpan<byte> buffer) { Check(buffer.Length);base.Write(buffer); }
        public override void WriteByte(byte value) { Check(1);base.WriteByte(value); }
        public override void SetLength(long value) { if(value>max) throw new IOException();base.SetLength(value); }
    }
}
