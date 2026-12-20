using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

internal static class RendererAudio
{
    internal const string Init = """
        (() => {
          let listener;
          const schedule = requestAnimationFrame.bind(window);
          Object.defineProperty(window, 'wallpaperRegisterAudioListener', {value: callback => {
            listener = typeof callback === 'function' ? callback : undefined;
            if (listener) schedule(() => {
              if (listener === callback) { try { callback(Array(128).fill(0)); } catch {} }
            });
          }});
          Object.defineProperty(window, '__sombraRendererAudio', {value: values => {
            if (listener) { try { listener(values); } catch {} }
            return Boolean(listener);
          }});
        })();
        """;

    internal static async Task Clear(CoreWebView2 core)
    {
        try {
            await core.ExecuteScriptAsync("window.__sombraRendererAudio(Array(128).fill(0))")
                .WaitAsync(TimeSpan.FromMilliseconds(150));
        } catch (Exception ex) when (ex is COMException or InvalidOperationException or TimeoutException) { }
    }

    internal static async Task Pump(CoreWebView2 core, Stream input, Stream reply, CancellationToken stop)
    {
        var packet = new byte[AudioPacket.FrameBytes];
        var bins = new float[AudioSpectrum.Bins];
        byte[][] responses = [[0], [1]];
        try {
            while (!stop.IsCancellationRequested) {
                await input.ReadExactlyAsync(packet, stop);
                var current = AudioPacket.Decode(packet, bins, AudioSupervisor.GetTickCount64());
                bool interested = false;
                if (!stop.IsCancellationRequested && !core.IsSuspended && core.Source == Package.Entry) {
                    // JSON is formed only from the fixed number of normalized numeric bins.
                    // It is not a host-object channel and has no access to PCM or devices.
                    var result = await core.ExecuteScriptAsync("window.__sombraRendererAudio(" +
                        JsonSerializer.Serialize(bins) + ")").WaitAsync(Program.Deadline, stop);
                    interested = current && result == "true";
                }
                await reply.WriteAsync(responses[interested ? 1 : 0], stop);
            }
        } catch (Exception ex) when (ex is IOException or ObjectDisposedException or OperationCanceledException or TimeoutException or COMException or InvalidOperationException) {
            // A broken audio side channel must not change the visual transport.
        }
    }
}
