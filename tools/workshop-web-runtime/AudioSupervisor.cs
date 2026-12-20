using System.Runtime.InteropServices;

// Independent from visual frame requests: at most one fixed-size spectrum and
// one reply byte in flight. A slow wall cannot build an audio queue.
internal sealed class AudioSupervisor : IDisposable
{
    internal const int LeaseMs = 1800;
    readonly Stream spectrumPipe, interestPipe;
    readonly CancellationTokenSource stop = new();
    readonly Thread worker;
    readonly object gate = new();
    readonly AutoResetEvent changed = new(false);
    long expires;
    int generation;

    internal AudioSupervisor(Stream spectrumPipe, Stream interestPipe)
    {
        this.spectrumPipe = spectrumPipe;
        this.interestPipe = interestPipe;
        worker = new Thread(Run) { IsBackground = true, Name = "Sombra wallpaper loopback" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
    }

    [DllImport("kernel32.dll")]
    internal static extern long GetTickCount64();

    internal void Permit(long deadline)
    {
        lock (gate) {
            var now = GetTickCount64();
            bool enable = deadline > now && deadline - now <= LeaseMs;
            if (!enable || now >= expires) generation++;
            expires = enable ? deadline : 0;
        }
        changed.Set();
    }

    (long Deadline, int Generation) ReadPermit(long now)
    {
        lock (gate) return (now < expires ? expires : 0, generation);
    }

    void Run()
    {
        AudioLoopback? source = null;
        var spectrum = new AudioSpectrum();
        Task<bool>? pending = null;
        bool sentActive = false, listener = false;
        int previousGeneration = -1, sentGeneration = -1;
        long nextSample = 0, nextRefresh = 0, sentAt = 0;
        void CloseSource() {
            source?.Dispose();
            source = null;
            spectrum.Reset();
        }
        try {
            while (!stop.IsCancellationRequested) {
                var now = GetTickCount64();
                var (deadline, epoch) = ReadPermit(now);
                bool active = deadline != 0;
                if (epoch != previousGeneration) {
                    previousGeneration = epoch;
                    listener = false;
                    nextRefresh = 0;
                    CloseSource();
                }
                if (pending is not null) {
                    if (pending.IsCompleted) {
                        listener = pending.GetAwaiter().GetResult() && sentActive && active && sentGeneration == epoch;
                        pending = null;
                    } else if (now - sentAt > LeaseMs) {
                        // Fail closed on a wedged renderer instead of extending the capture.
                        return;
                    }
                }
                if (!active || !listener) {
                    if (source is not null) CloseSource();
                } else {
                    try {
                        if (now >= nextRefresh) {
                            nextRefresh = now + 1000;
                            source ??= new AudioLoopback();
                            source.Refresh(spectrum);
                        }
                        source?.Drain(spectrum, now);
                    } catch (Exception ex) when (ex is COMException or InvalidDataException or InvalidCastException) {
                        CloseSource();
                    }
                }

                var permission = ReadPermit(GetTickCount64());
                bool current = active && permission.Deadline != 0 && permission.Generation == epoch;
                if (pending is null && (current || sentActive) && now >= nextSample) {
                    nextSample = now + (current && !listener ? 200 : 33);
                    var packet = new byte[AudioPacket.FrameBytes];
                    if (current) AudioPacket.Authorize(packet, permission.Deadline, now);
                    if (current && listener && source is not null) spectrum.Write(packet.AsSpan(AudioPacket.HeaderBytes), now);
                    sentAt = now;
                    sentGeneration = epoch;
                    sentActive = current;
                    pending = Exchange(packet);
                }
                int delay = pending is null ? (int)Math.Clamp(nextSample - now, 1, source is null ? 25 : 10) : 10;
                changed.WaitOne(!current && pending is null && !sentActive ? Timeout.Infinite : delay);
            }
        } catch (Exception ex) when (ex is IOException or ObjectDisposedException or OperationCanceledException or InvalidDataException or COMException) {
            // Audio is optional. Visual isolation and rendering continue unchanged.
        } finally { CloseSource(); }
    }

    async Task<bool> Exchange(byte[] packet)
    {
        await spectrumPipe.WriteAsync(packet, stop.Token);
        byte[] response = new byte[1];
        await interestPipe.ReadExactlyAsync(response, stop.Token);
        return response[0] switch { 0 => false, 1 => true, _ => throw new InvalidDataException() };
    }

    public void Dispose()
    {
        Permit(0);
        stop.Cancel();
        changed.Set();
        // Cancel/close only these audio handles; never wait on the visual stream.
        spectrumPipe.Dispose();
        interestPipe.Dispose();
        if (worker.Join(350)) { changed.Dispose(); stop.Dispose(); }
    }
}
