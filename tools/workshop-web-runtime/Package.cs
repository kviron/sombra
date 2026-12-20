using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

internal sealed record Asset(byte[] Bytes, string Mime);
internal sealed class Package {
    internal const int MaximumBytes = 32 * 1024 * 1024;
    private const int MaximumRasterBytes = (MaximumBytes / 4) * 3;
    internal const string Origin = "https://sombra-wallpaper.invalid/";
    internal const string Entry = Origin + "__sombra_entry.html";
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly Regex NamePattern = new(@"\A[A-Za-z0-9][A-Za-z0-9 ._\-]{0,252}[A-Za-z0-9]\z", RegexOptions.CultureInvariant);

    internal IReadOnlyDictionary<string, Asset> Items { get; }
    internal string? PropertyDefaultsScript { get; }

    internal Package(byte[] bytes) {
        if (bytes.Length > MaximumBytes || !bytes.AsSpan().StartsWith("SOMBRA-WEB/1\n"u8)) throw new InvalidDataException();
        using var document = JsonDocument.Parse(bytes.AsMemory("SOMBRA-WEB/1\n"u8.Length));
        var json = document.RootElement;
        if (json.GetProperty("version").GetInt32() != 1 || (json.TryGetProperty("scripts_unavailable", out var unavailable) && unavailable.GetBoolean())) throw new InvalidDataException();
        var result = new Dictionary<string, Asset>(StringComparer.Ordinal);
        result[Entry] = new Asset(GetText(json, "html", 256 * 1024), "text/html; charset=utf-8");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int css = 0, raster = 0;
        string AddName(JsonElement item) {
            var name = item.GetProperty("name").GetString();
            if (name is null || !name.Split('/').All(segment => NamePattern.IsMatch(segment)) ||
                !names.Add(name) || names.Count >= 96) throw new InvalidDataException();
            return name;
        }
        foreach (var item in json.GetProperty("styles").EnumerateArray()) {
            var name = AddName(item);
            if (!name.EndsWith(".css", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
            var value = GetText(item, "text", 512 * 1024 - css);
            css += value.Length;
            result.Add(ResourceUrl(name), new Asset(value, "text/css; charset=utf-8"));
        }
        if (json.TryGetProperty("scripts", out var scripts)) {
            foreach (var item in scripts.EnumerateArray()) {
                var name = AddName(item);
                var extension = Path.GetExtension(name);
                if (!extension.Equals(".js", StringComparison.OrdinalIgnoreCase) && !extension.Equals(".mjs", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                result.Add(ResourceUrl(name), new Asset(GetText(item, "text", MaximumBytes), "text/javascript; charset=utf-8"));
            }
        }
        foreach (var item in json.GetProperty("images").EnumerateArray()) {
            var name = AddName(item);
            var image = item.GetProperty("base64").GetBytesFromBase64();
            raster += image.Length;
            string mime = item.GetProperty("mime").GetString() ?? "";
            ParseImage(name, mime, image);
            if (raster > MaximumRasterBytes) throw new InvalidDataException();
            result.Add(ResourceUrl(name), new Asset(image, mime));
        }
        Items = result;
        PropertyDefaultsScript = UserPropertyDefaults.Script(json);
    }

    private static string ResourceUrl(string name) =>
        Origin + string.Join("/", name.Split('/').Select(Uri.EscapeDataString));

    private static byte[] GetText(JsonElement item, string key, int max) {
        var bytes = Utf8.GetBytes(item.GetProperty(key).GetString() ?? throw new InvalidDataException());
        if (bytes.Length > max) throw new InvalidDataException();
        return bytes;
    }

    private static void ParseImage(string name, string mime, ReadOnlySpan<byte> bytes) {
        var extension = Path.GetExtension(name).ToLowerInvariant();
        bool valid = mime switch {
            "image/png" => extension == ".png" && bytes.StartsWith(Frame.Png),
            "image/jpeg" => extension is ".jpg" or ".jpeg" && bytes.StartsWith(new byte[]{255, 216, 255}),
            "image/webp" => extension == ".webp" && bytes.Length >= 12 && bytes.StartsWith("RIFF"u8) && bytes[8..].StartsWith("WEBP"u8),
            _ => false
        };
        if (!valid) throw new InvalidDataException();
    }

    internal static byte[] ReadBounded(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
        using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length is <= 0 or > MaximumBytes) throw new InvalidDataException();
        byte[] bytes = new byte[checked((int)stream.Length)];
        stream.ReadExactly(bytes);
        if (stream.ReadByte() != -1) throw new InvalidDataException();
        return bytes;
    }
}

internal static class BundledImageCors {
    internal static string Script(Package package) {
        var images = package.Items
            .Where(item => item.Value.Mime.StartsWith("image/", StringComparison.Ordinal))
            .Select(item => item.Key);
        // A sandboxed document is opaque, even for its own bundled images. Give
        // dynamic src assignments the same anonymous CORS option that authors
        // can already request. The resource handler still allows only the bundle.
        return $$"""
            (() => {
                const allowed = new Set({{JsonSerializer.Serialize(images)}});
                const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
                Object.defineProperty(HTMLImageElement.prototype, 'src', {
                    ...imageSrc,
                    set(value) {
                        if (this instanceof HTMLImageElement && typeof value === 'string' &&
                            !this.hasAttribute('crossorigin')) {
                            let url;
                            try { url = new URL(value, document.baseURI).href; } catch {}
                            if (allowed.has(url)) this.crossOrigin = 'anonymous';
                        }
                        return Reflect.apply(imageSrc.set, this, [value]);
                    }
                });
            })();
            """;
    }
}
