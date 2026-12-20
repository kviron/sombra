using System.Buffers.Binary;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Windows.Media.Control;
using Windows.Storage.Streams;

internal sealed record MediaSnapshot(bool Enabled, int State, string Title, string Artist,
    string AlbumTitle, string Thumbnail)
{
    internal static readonly MediaSnapshot Off = new(false, 0, "", "", "", "");
    internal static readonly MediaSnapshot Empty = Off with { Enabled = true };
}

internal sealed class MediaSource
{
    const int MaxTextBytes = 512, MaxEncoded = 512 * 1024, MaxCover = 80 * 1024;
    const int MaxEdge = 4096, MaxPixels = 4 * 1024 * 1024, ThumbnailEdge = 128;
    static readonly byte[] PngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
    GlobalSystemMediaTransportControlsSessionManager? manager;
    byte[]? lastArtHash;
    string lastArt = "";

    // No title, artist, app identity or previous media session is retained.
    internal void Reset()
    {
        manager = null;
        ClearArtwork();
    }

    void ClearArtwork()
    {
        lastArtHash = null;
        lastArt = "";
    }

    internal async Task<MediaSnapshot> Read(bool artwork, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763)) return MediaSnapshot.Off;
        try {
            manager ??= await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask(stop);
            stop.ThrowIfCancellationRequested();
            var session = manager.GetCurrentSession();
            var state = session?.GetPlaybackInfo()?.PlaybackStatus switch {
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => 1,
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => 2,
                _ => 0
            };
            if (session is null || state == 0) {
                ClearArtwork();
                return MediaSnapshot.Empty;
            }
            stop.ThrowIfCancellationRequested();
            var p = await session.TryGetMediaPropertiesAsync().AsTask(stop);
            if (p is null) {
                ClearArtwork();
                return MediaSnapshot.Empty;
            }
            string thumbnail = "";
            if (artwork && p.Thumbnail is not null) {
                try { thumbnail = await ReadArtwork(p.Thumbnail, stop); }
                catch (Exception ex) when (UnavailableError(ex, stop)) { ClearArtwork(); }
            } else ClearArtwork();
            stop.ThrowIfCancellationRequested();
            return new(true, state, Text(p.Title), Text(p.Artist), Text(p.AlbumTitle), thumbnail);
        } catch (Exception ex) when (UnavailableError(ex, stop)) {
            Reset();
            return MediaSnapshot.Off;
        }
    }

    static bool UnavailableError(Exception ex, CancellationToken stop) =>
        ex is COMException or UnauthorizedAccessException or IOException or InvalidOperationException or
              PlatformNotSupportedException or TypeLoadException or ArgumentException or
              DllNotFoundException or EntryPointNotFoundException ||
        (ex is OperationCanceledException && !stop.IsCancellationRequested);

    internal static string Text(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        int bytes = MaxTextBytes;
        var result = new StringBuilder(Math.Min(text.Length, bytes));
        foreach (Rune rune in text.EnumerateRunes()) {
            if (bytes < rune.Utf8SequenceLength) break;
            result.Append(Rune.IsControl(rune) ? ' ' : rune.ToString());
            bytes -= rune.Utf8SequenceLength;
        }
        var clean = result.ToString();
        var trimmed = clean.TrimStart();
        // Some players use a path or URL as a fallback display name.
        if (trimmed.StartsWith("file:", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("//", StringComparison.Ordinal) ||
            trimmed.StartsWith(@"\\", StringComparison.Ordinal) ||
            (trimmed.Length >= 3 && char.IsAsciiLetter(trimmed[0]) &&
                trimmed[1] == ':' && trimmed[2] is '\\' or '/')) return "";
        return clean;
    }

    async Task<string> ReadArtwork(IRandomAccessStreamReference reference, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        using var stream = await reference.OpenReadAsync().AsTask(stop);
        ulong size = stream.Size;
        if (size == 0 || size > MaxEncoded) {
            ClearArtwork();
            return "";
        }
        using var reader = new DataReader(stream);
        if (await reader.LoadAsync((uint)size).AsTask(stop) != size) {
            ClearArtwork();
            return "";
        }
        var encoded = new byte[(int)size];
        reader.ReadBytes(encoded);
        stop.ThrowIfCancellationRequested();
        var digest = SHA256.HashData(encoded);
        if (lastArtHash is not null && digest.AsSpan().SequenceEqual(lastArtHash)) return lastArt;
        var png = BoundedPng(encoded);
        stop.ThrowIfCancellationRequested();
        lastArtHash = digest;
        lastArt = png;
        return png;
    }

    internal static string BoundedPng(byte[] encoded)
    {
        if (encoded.Length > MaxEncoded || !Dimensions(encoded, out int width, out int height, out bool png)) return "";
        try {
            using var input = new MemoryStream(encoded, writable: false);
            using var source = Image.FromStream(input, useEmbeddedColorManagement: false, validateImageData: true);
            Guid format = png ? ImageFormat.Png.Guid : ImageFormat.Jpeg.Guid;
            if (source.RawFormat.Guid != format || source.Width != width || source.Height != height) return "";
            double scale = Math.Min(1d, ThumbnailEdge / (double)Math.Max(width, height));
            int w = Math.Max(1, (int)Math.Round(width * scale)), h = Math.Max(1, (int)Math.Round(height * scale));
            using var thumbnail = new Bitmap(w, h, PixelFormat.Format32bppPArgb);
            using (var graphics = Graphics.FromImage(thumbnail)) {
                graphics.CompositingMode = CompositingMode.SourceCopy;
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.DrawImage(source, new Rectangle(0, 0, w, h), 0, 0, width, height, GraphicsUnit.Pixel);
            }
            using var output = new MemoryStream();
            thumbnail.Save(output, ImageFormat.Png);
            return output.Length <= MaxCover ? Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length) : "";
        } catch (Exception ex) when (ex is ArgumentException or ExternalException or OutOfMemoryException or InvalidOperationException) {
            // GDI+ also reports malformed images as OutOfMemoryException.
            return "";
        }
    }

    static bool Dimensions(ReadOnlySpan<byte> data, out int width, out int height, out bool png)
    {
        width = height = 0;
        png = data.StartsWith(PngSignature);
        if (png) {
            if (data.Length < 33 || !data[8..16].SequenceEqual("\0\0\0\rIHDR"u8)) return false;
            uint w = BinaryPrimitives.ReadUInt32BigEndian(data[16..]);
            uint h = BinaryPrimitives.ReadUInt32BigEndian(data[20..]);
            if (w > MaxEdge || h > MaxEdge) return false;
            width = (int)w;
            height = (int)h;
            return GoodDimensions(width, height);
        }
        if (data.Length < 4 || data[0] != 255 || data[1] != 216) return false;
        int offset = 2;
        while (offset + 2 < data.Length && data[offset++] == 255) {
            while (offset < data.Length && data[offset] == 255) offset++;
            if (offset >= data.Length) return false;
            byte marker = data[offset++];
            if (marker is < 0xc0 or 0xda or 0xd8 or 0xd9 || (marker >= 0xf0 && marker != 0xfe) || offset + 2 > data.Length) return false;
            int length = BinaryPrimitives.ReadUInt16BigEndian(data[offset..]);
            if (length < 2 || length > data.Length - offset) return false;
            if (marker is 0xc0 or 0xc1 or 0xc2) {
                if (length < 8 || data[offset + 2] != 8) return false;
                height = BinaryPrimitives.ReadUInt16BigEndian(data[(offset + 3)..]);
                width = BinaryPrimitives.ReadUInt16BigEndian(data[(offset + 5)..]);
                return GoodDimensions(width, height);
            }
            offset += length;
        }
        return false;
    }

    static bool GoodDimensions(int width, int height) =>
        width is > 0 and <= MaxEdge && height is > 0 and <= MaxEdge && width * height <= MaxPixels;
}
