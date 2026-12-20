using DepotDownloader;

static void Require(bool good, string description)
{
    if (!good) throw new Exception(description);
}
static void Reject(Action action, string description)
{
    try { action(); } catch (IOException) { return; }
    throw new Exception(description);
}
foreach (var name in new[] {"project.json", "scene.pkg", "Ночное море.webm", "playback.mp4", "cover.GIF"})
    Require(WorkshopPathPolicy.IsMedia(name), "Expected normal media " + name);
foreach (var name in new[] {"nested/cover.png", "nested/scene.pkg", "other.pkg", ".hidden.jpg", "aux.jpg", "readme.txt", "script.js", "dir:cover.png", "a.png "})
    Require(!WorkshopPathPolicy.IsMedia(name), "Refuse non-media or disallowed name");
Require(WorkshopPathPolicy.Fits(0, WorkshopPathPolicy.DownloadLimit), "Limits include the exact boundary");
Require(!WorkshopPathPolicy.Fits(1, WorkshopPathPolicy.DownloadLimit), "Refuse total excess");
Require(!WorkshopPathPolicy.Fits(ulong.MaxValue, 1), "Refuse arithmetic overflow");
Require(WorkshopPathPolicy.ValidRange(256, 200, 56), "Valid final chunk");
Require(!WorkshopPathPolicy.ValidRange(256, 200, 57), "Refuse write after end of declared media");
Require(!WorkshopPathPolicy.ValidRange(1, ulong.MaxValue, 1), "Refuse arithmetic overflow in chunk");
Require(WorkshopPathPolicy.IsAllowedSteamUri("https://cdn.steamusercontent.com/wallpaper", out _), "Allowed HTTPS media host");
Require(!WorkshopPathPolicy.IsAllowedSteamUri("https://example.test/wallpaper", out _), "Refuse unknown origin");
Require(!WorkshopPathPolicy.IsAllowedSteamUri("http://cdn.steamusercontent.com/wallpaper", out _), "Refuse non-TLS origin");
var root = Directory.CreateTempSubdirectory("sombra-policy-").FullName;
try
{
    var canonical = WorkshopPathPolicy.RequireEmptyRoot(root);
    var file = WorkshopPathPolicy.MediaPath(canonical, "preview.jpg");
    Require(Path.GetDirectoryName(file) == canonical, "Normal file is directly in staging");
    Reject(() => WorkshopPathPolicy.MediaPath(canonical, "nested/preview.jpg"), "Reject nested destinations");
    await using (var output = new MemoryStream())
    {
        await WorkshopPathPolicy.CopyBoundedAsync(new MemoryStream([1, 2, 3]), output, default);
        Require(output.ToArray().SequenceEqual(new byte[] {1, 2, 3}), "Copies byte-for-byte");
    }
    await File.WriteAllBytesAsync(file, [1]);
    Reject(() => WorkshopPathPolicy.RequireEmptyRoot(root), "Existing staging data re-used");
    if (OperatingSystem.IsLinux())
    {
        File.CreateSymbolicLink(Path.Combine(root, "symlink.jpg"), file);
        Reject(() => WorkshopPathPolicy.MediaPath(canonical, "symlink.jpg"), "Rejected existing symbolically-linked destination");
    }
}
finally { Directory.Delete(root, true); }
Console.WriteLine("PASS bounded media, trust domains, staging and non-link destinations");
