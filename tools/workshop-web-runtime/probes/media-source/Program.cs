using System.Buffers.Binary;
using System.Drawing.Imaging;
using System.Text;

static void Require(bool expected, string description)
{
    if (!expected) throw new InvalidOperationException(description);
}

Require(MediaSource.Text(null) == "", "Missing metadata is empty.");
Require(MediaSource.Text("LIVE: Song 🚀\u0003") == "LIVE: Song 🚀 ", "Text and Unicode survive; control characters do not.");
Require(Encoding.UTF8.GetByteCount(MediaSource.Text(string.Concat(Enumerable.Repeat("🎵", 256)))) == 512,
    "The bounded text never splits a multi-byte code point.");
foreach (var value in new[] { @"C:\unknown\track", "file:///track", @"\\host\share", "//host/share", " https://example.invalid/track" })
    Require(MediaSource.Text(value) == "", "A fallback host path or URL is not exposed.");

using var image = new Bitmap(384, 192);
using (var graphics = Graphics.FromImage(image)) graphics.Clear(Color.Purple);
byte[]? original = null;
foreach (var format in new[] { ImageFormat.Png, ImageFormat.Jpeg }) {
    using var file = new MemoryStream();
    image.Save(file, format);
    var bytes = file.ToArray();
    original ??= bytes;
    using var prepared = new MemoryStream(Convert.FromBase64String(MediaSource.BoundedPng(bytes)));
    using var png = Image.FromStream(prepared);
    Require(png.RawFormat.Guid == ImageFormat.Png.Guid && png.Width == 128 && png.Height == 64,
        "An allowed image is re-encoded as a small PNG.");
}
var pngInput = original ?? throw new InvalidOperationException("Missing source PNG fixture.");
Require(MediaSource.BoundedPng(pngInput.AsSpan(0, 40).ToArray()) == "", "Truncated PNG is rejected.");
BinaryPrimitives.WriteUInt32BigEndian(pngInput.AsSpan(16), 30000);
Require(MediaSource.BoundedPng(pngInput) == "", "An oversized header is rejected before decoding.");
Require(MediaSource.BoundedPng(new byte[512 * 1024 + 1]) == "", "An oversized encoded input is rejected.");
Require(MediaSource.BoundedPng("<svg/>"u8.ToArray()) == "", "An unsupported image is rejected.");
Console.WriteLine("Synthetic media text and artwork passed; no OS media session was read.");
