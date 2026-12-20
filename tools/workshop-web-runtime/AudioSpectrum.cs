using System.Buffers.Binary;
using System.Numerics;

internal sealed class AudioSpectrum
{
    internal const int Bins = 128;
    internal const int Bytes = Bins * sizeof(ushort);
    const int Window = 4096;
    static readonly double[] Hann = Enumerable.Range(0, Window)
        .Select(i => .5 - .5 * Math.Cos(2 * Math.PI * i / (Window - 1))).ToArray();
    readonly float[] left = new float[Window], right = new float[Window];
    readonly Complex[] work = new Complex[Window];
    readonly int[] ends = new int[Bins / 2 + 1];
    int position, count, rate;
    long last;

    internal void Reset()
    {
        Array.Clear(left); Array.Clear(right); Array.Clear(work);
        position = count = rate = 0;
        last = 0;
    }

    internal void Add(float l, float r, int sampleRate, long now)
    {
        if (rate != sampleRate) {
            Reset();
            rate = sampleRate;
            // Keep bass bands narrow and use coarser bins near the top of the spectrum.
            double maximum = Math.Min(20000, sampleRate / 2d);
            for (int i = 0; i < ends.Length; i++)
                ends[i] = Math.Clamp((int)Math.Round(20 * Math.Pow(maximum / 20, i / 64d) * Window / rate), 1, Window / 2);
        }
        left[position] = float.IsFinite(l) ? Math.Clamp(l, -1, 1) : 0;
        right[position] = float.IsFinite(r) ? Math.Clamp(r, -1, 1) : 0;
        position = (position + 1) % Window;
        count = Math.Min(count + 1, Window);
        last = now;
    }

    internal void Write(Span<byte> destination, long now)
    {
        if (destination.Length != Bytes) throw new ArgumentException(nameof(destination));
        destination.Clear();
        if (count < Window || now - last > 150) return;
        Channel(left, destination[..(Bytes / 2)]);
        Channel(right, destination[(Bytes / 2)..]);
    }

    void Channel(float[] source, Span<byte> destination)
    {
        for (int i = 0; i < Window; i++)
            work[i] = source[(position + i) % Window] * Hann[i];
        Transform(work);
        for (int band = 0; band < Bins / 2; band++) {
            double peak = 0;
            for (int bin = ends[band]; bin < Math.Max(ends[band] + 1, ends[band + 1]); bin++)
                peak = Math.Max(peak, work[bin].Magnitude);
            // Correct the Hann window and two-sided FFT, then calibrate for a visualizer.
            // Linear amplitudes can quantize to black inside older wallpaper shaders.
            double amplitude = 4 * peak / Window;
            double level = double.IsFinite(amplitude) && amplitude > 0
                ? Math.Clamp(1 + 20 * Math.Log10(amplitude) / 70, 0, 1)
                : 0;
            var encoded = (ushort)Math.Round(level * ushort.MaxValue);
            BinaryPrimitives.WriteUInt16LittleEndian(destination[(band * 2)..], encoded);
        }
    }

    static void Transform(Complex[] data)
    {
        for (int i = 1, j = 0; i < data.Length; i++) {
            int bit = data.Length >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) (data[i], data[j]) = (data[j], data[i]);
        }
        for (int length = 2; length <= data.Length; length *= 2) {
            var step = Complex.FromPolarCoordinates(1, -2 * Math.PI / length);
            for (int offset = 0; offset < data.Length; offset += length) {
                var phase = Complex.One;
                for (int i = 0; i < length / 2; i++) {
                    int even = offset + i, odd = even + length / 2;
                    var value = phase * data[odd];
                    data[odd] = data[even] - value;
                    data[even] += value;
                    phase *= step;
                }
            }
        }
    }
}

internal static class AudioPacket
{
    internal const int HeaderBytes = sizeof(long);
    internal const int FrameBytes = HeaderBytes + AudioSpectrum.Bytes;
    const int LifetimeMs = 120;

    internal static void Authorize(Span<byte> packet, long allowedUntil, long now) =>
        BinaryPrimitives.WriteInt64LittleEndian(packet, Math.Min(allowedUntil, now + LifetimeMs));

    internal static bool Decode(ReadOnlySpan<byte> packet, Span<float> bins, long now)
    {
        if (packet.Length != FrameBytes || bins.Length != AudioSpectrum.Bins) throw new InvalidDataException();
        long expires = BinaryPrimitives.ReadInt64LittleEndian(packet);
        bool current = expires > now && expires - now <= LifetimeMs;
        for (int i = 0; i < bins.Length; i++)
            bins[i] = current ? BinaryPrimitives.ReadUInt16LittleEndian(packet[(HeaderBytes + i * 2)..]) / 65535f : 0;
        return current;
    }
}
