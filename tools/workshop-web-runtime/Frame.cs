using System.Buffers.Binary;

internal static class Frame {
    internal static readonly byte[] Png = [137, 80, 78, 71, 13, 10, 26, 10];

    internal static (int Width, int Height) Dimensions(string width, string height) {
        if (!int.TryParse(width, out int w) || !int.TryParse(height, out int h) ||
            w <= 0 || h <= 0) throw new InvalidDataException();
        _ = Bound(w, h); // checked .NET buffer representation, not a monitor-side cap
        return (w, h);
    }

    internal static int Bound(int width, int height) => checked(width * height * 8 + 65536);

    internal static void Validate(ReadOnlySpan<byte> bytes, int width, int height) {
        if (bytes.Length < 45 || bytes.Length > Bound(width, height) || !bytes.StartsWith(Png)
            || !bytes[12..].StartsWith("IHDR"u8) || BinaryPrimitives.ReadUInt32BigEndian(bytes[8..]) != 13
            || BinaryPrimitives.ReadUInt32BigEndian(bytes[16..]) != width
            || BinaryPrimitives.ReadUInt32BigEndian(bytes[20..]) != height
            || !bytes[^8..].StartsWith("IEND"u8))
            throw new InvalidDataException();
    }
}
