using System.Buffers.Binary;
using System.Text.Json;

// Separate from both frame and spectrum transport. One exchange and one source
// read at a time; no queued snapshots and no watch when the active lease ends.
internal sealed class MediaSupervisor : IDisposable
{
    internal const int LeaseMs = 1500;
    internal const int PacketBytes = 180 * 1024;
    readonly Stream outbound, inbound;
    readonly Func<bool, CancellationToken, Task<MediaSnapshot>> read;
    readonly Action reset;
    readonly CancellationTokenSource stop = new();
    readonly AutoResetEvent changed = new(false);
    readonly object gate = new();
    readonly Thread worker;
    long expiry;
    int generation;
    CancellationTokenSource? activeRead;

    internal MediaSupervisor(Stream outbound, Stream inbound,
        Func<bool, CancellationToken, Task<MediaSnapshot>> read, Action reset)
    {
        (this.outbound, this.inbound, this.read, this.reset) = (outbound, inbound, read, reset);
        worker = new Thread(Run) { IsBackground = true, Name = "Sombra wallpaper media" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
    }

    internal void Permit(long deadline)
    {
        bool wake;
        lock (gate) {
            var now = AudioSupervisor.GetTickCount64();
            bool valid = deadline > now && deadline - now <= LeaseMs;
            wake = !valid || now >= expiry;
            if (wake) {
                generation++;
                if (activeRead is { } pending) _ = pending.CancelAsync();
            }
            expiry = valid ? deadline : 0;
        }
        // Renewal extends authorization, not the sampling rate.
        if (wake) changed.Set();
    }

    (long Deadline, int Epoch) Active()
    {
        lock (gate) {
            var now = AudioSupervisor.GetTickCount64();
            return (expiry > now ? expiry : 0, generation);
        }
    }

    void Run()
    {
        var cancel = stop.Token;
        int previous = -1;
        byte interest = 0;
        bool sentActive = false;
        try {
            while (!cancel.IsCancellationRequested) {
                var (deadline, epoch) = Active();
                if (previous != epoch || deadline == 0) {
                    interest = 0;
                    reset();
                }
                previous = epoch;
                if (deadline == 0 && !sentActive) {
                    changed.WaitOne();
                    continue;
                }

                MediaSnapshot snapshot = deadline == 0 ? MediaSnapshot.Off : MediaSnapshot.Empty;
                if (deadline != 0 && (interest & 7) != 0) {
                    using var readStop = CancellationTokenSource.CreateLinkedTokenSource(cancel);
                    lock (gate) {
                        long budget = expiry - AudioSupervisor.GetTickCount64();
                        if (budget <= 0 || generation != epoch) continue;
                        readStop.CancelAfter((int)Math.Min(budget, 700));
                        activeRead = readStop;
                    }
                    try {
                        // The source must observe cancellation, including WinRT operations.
                        // Don't start another OS read until this one has unwound.
                        snapshot = read((interest & 2) != 0, readStop.Token).GetAwaiter().GetResult();
                    } catch (OperationCanceledException) { snapshot = MediaSnapshot.Off; }
                    finally { lock (gate) activeRead = null; }
                }

                var current = Active();
                if (current.Epoch != epoch) continue;
                deadline = current.Deadline;
                if (deadline == 0) snapshot = MediaSnapshot.Off;
                // Status/Playback/Properties do not opt in to album-art bytes.
                if ((interest & 7) == 0) reset();
                if ((interest & 2) == 0) snapshot = snapshot with { Thumbnail = "" };
                if ((interest & 1) == 0) snapshot = snapshot with { Title = "", Artist = "", AlbumTitle = "" };
                var payload = JsonSerializer.SerializeToUtf8Bytes(snapshot);
                if (payload.Length > PacketBytes && snapshot.Thumbnail.Length > 0) {
                    // Escaping can expand the preview on the wire. Retain the
                    // track rather than losing all metadata for oversized art.
                    payload = JsonSerializer.SerializeToUtf8Bytes(snapshot with { Thumbnail = "" });
                }
                if (payload.Length > PacketBytes) throw new InvalidDataException();
                sentActive = deadline != 0;
                interest = Exchange(deadline, payload, cancel).WaitAsync(TimeSpan.FromMilliseconds(900), cancel)
                    .GetAwaiter().GetResult();
                changed.WaitOne((interest & 7) != 0 ? 500 : 250);
            }
        } catch (Exception ex) when (ex is IOException or ObjectDisposedException or TimeoutException
            or OperationCanceledException or InvalidDataException) {
            // Optional side channel: fail closed, leaving both audio and frames alone.
        } finally { reset(); }
    }

    async Task<byte> Exchange(long deadline, byte[] payload, CancellationToken cancel)
    {
        var header = new byte[12];
        BinaryPrimitives.WriteInt64LittleEndian(header, deadline);
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(8), payload.Length);
        await outbound.WriteAsync(header, cancel);
        await outbound.WriteAsync(payload, cancel);
        var response = new byte[1];
        await inbound.ReadExactlyAsync(response, cancel);
        if (response[0] > 15) throw new InvalidDataException();
        return response[0];
    }

    public void Dispose()
    {
        Permit(0);
        stop.Cancel();
        changed.Set();
        outbound.Dispose();
        inbound.Dispose();
        if (worker.Join(350)) { changed.Dispose(); stop.Dispose(); }
    }
}
