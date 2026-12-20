using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

internal static class RendererMedia
{
    internal const string Init = """
        (() => {
          const callbacks = [], last = [];
          const names = ['Properties','Thumbnail','Playback','Status'];
          const schedule = queueMicrotask.bind(window);
          const json = JSON.stringify.bind(JSON);
          const later = setTimeout.bind(window);
          const cancel = clearTimeout.bind(window);
          let leaseTimer;
          const active = {Enabled:false,State:0,Title:'',Artist:'',AlbumTitle:'',Thumbnail:''};
          let latest = active;
          Object.defineProperty(window, 'wallpaperMediaIntegration', {value: Object.freeze({
            PLAYBACK_STOPPED:0, PLAYBACK_PLAYING:1, PLAYBACK_PAUSED:2
          })});
          function emit(i) {
            const cb = callbacks[i];
            if (!cb) return;
            const s = latest;
            const event = i === 0 ? {title:s.Title,artist:s.Artist,albumTitle:s.AlbumTitle,
                subTitle:'',albumArtist:'',genres:'',contentType:''} :
              i === 1 ? {thumbnail:'data:image/png;base64,'+s.Thumbnail,
                primaryColor:'#000000',secondaryColor:'#000000',tertiaryColor:'#000000',
                textColor:s.Thumbnail?'#FFFFFF':'#000000',highContrastColor:s.Thumbnail?'#FFFFFF':'#000000'} :
              i === 2 ? {state:s.State} : {enabled:s.Enabled};
            const data = json(event);
            if (data === last[i]) return;
            last[i] = data;
            try { cb(event); } catch {}
          }
          names.forEach((name, i) => Object.defineProperty(window, 'wallpaperRegisterMedia'+name+'Listener',{
            value: callback => {
              callbacks[i] = typeof callback === 'function' ? callback : undefined;
              last[i] = undefined;
              if (callbacks[i]) schedule(() => emit(i));
            }
          }));
          // Optional timeline not supplied by Sombra. Registration won't stop
          // an otherwise compatible wallpaper when the player supplies no timeline.
          Object.defineProperty(window, 'wallpaperRegisterMediaTimelineListener', {value: () => {}});
          Object.defineProperty(window, '__sombraRendererMedia', {value: (snapshot, lease) => {
            if (snapshot !== undefined) {
              latest = snapshot || active;
              cancel(leaseTimer);
              if (snapshot?.Enabled) leaseTimer = later(() => {
                latest = active;
                for (let i=0;i<4;i++) emit(i);
              }, lease);
              for (let i=0;i<4;i++) emit(i);
            }
            let mask = 0;
            for (let i=0;i<4;i++) if (callbacks[i]) mask |= 1<<i;
            return mask;
          }});
        })();
        """;

    internal static async Task Clear(CoreWebView2 core)
    {
        try {
            await core.ExecuteScriptAsync("window.__sombraRendererMedia(null)").WaitAsync(TimeSpan.FromMilliseconds(150));
        } catch (Exception ex) when (ex is COMException or InvalidOperationException or TimeoutException) { }
    }

    internal static async Task Pump(CoreWebView2 core, Stream input, Stream output, CancellationToken stop)
    {
        var header = new byte[12];
        var payload = new byte[MediaSupervisor.PacketBytes];
        var resultByte = new byte[1];
        try {
            while (!stop.IsCancellationRequested) {
                await input.ReadExactlyAsync(header, stop);
                long deadline = BinaryPrimitives.ReadInt64LittleEndian(header);
                int bytes = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(8));
                if (bytes <= 0 || bytes > payload.Length) throw new InvalidDataException();
                await input.ReadExactlyAsync(payload.AsMemory(0, bytes), stop);
                resultByte[0] = 0;
                if (!stop.IsCancellationRequested && !core.IsSuspended && core.Source == Package.Entry) {
                    long remaining = deadline - AudioSupervisor.GetTickCount64();
                    // All code comes from the fixed JSON serializer in the trusted
                    // supervisor; the renderer never executes page-supplied code here.
                    string argument = deadline > 0 && remaining is > 0 and <= MediaSupervisor.LeaseMs
                        ? Encoding.UTF8.GetString(payload, 0, bytes) : "null";
                    string delay = Math.Clamp(remaining, 0, MediaSupervisor.LeaseMs)
                        .ToString(System.Globalization.CultureInfo.InvariantCulture);
                    string result = await core.ExecuteScriptAsync("window.__sombraRendererMedia("+argument+","+delay+")")
                        .WaitAsync(TimeSpan.FromMilliseconds(500), stop);
                    if (byte.TryParse(result, out byte mask) && mask <= 15) resultByte[0] = mask;
                }
                await output.WriteAsync(resultByte, stop);
            }
        } catch (Exception ex) when (ex is IOException or ObjectDisposedException or TimeoutException
            or OperationCanceledException or InvalidDataException or COMException or InvalidOperationException) {
            if (!stop.IsCancellationRequested && !core.IsSuspended && core.Source == Package.Entry) await Clear(core);
        }
    }
}
