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
WorkshopTree.Validate([
    ("index.html", false, null),
    ("css/base.css", false, null),
    ("js/library.mjs", false, null),
    ("assets/Scenes/part.dat", false, null),
    ("assets/unused.exe", false, null),
    ("resources/empty", true, null),
]);
WorkshopTree.Validate(Enumerable.Range(0, 5000).Select(i => ($"assets/item-{i}.unknown", false, (string?)null)));
Reject(() => WorkshopTree.Validate([("Folder/a", false, null), ("folder/b", false, null)]), "Reject ambiguous Windows casing");
Reject(() => WorkshopTree.Validate([("Folder", false, null), ("Folder/a", false, null)]), "Reject file-directory conflict");
Reject(() => WorkshopTree.Validate([("outside", false, "../foreign")]), "Don't materialize links");
foreach (var name in new[] {"..", "../out", "nested/../../out", "/rooted", "nested/a:stream", "AUX.txt", "nested/a. ", "dir//a"})
    Reject(() => WorkshopTree.Components(name), "Invalid Windows path is refused");
const ulong large = 650UL * 1024 * 1024;
Require(WorkshopPathPolicy.ReadStorageGrant(new StringReader("681574400\n"), large) == large, "A fresh declared payload above 512 MiB is admitted");
Reject(() => WorkshopPathPolicy.ReadStorageGrant(new StringReader("681574399\n"), large), "Never accept a mismatched declared grant");
Reject(() => WorkshopPathPolicy.ReadStorageGrant(new StringReader("0\n"), 0), "No available space rejects unknown length");
Reject(() => WorkshopPathPolicy.ReadStorageGrant(new StringReader("18446744073709551616\n"), 0), "Integer overflow refused");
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
    var file = Path.Combine(canonical, "preview.jpg");
    if (OperatingSystem.IsWindows())
    {
        WorkshopTree.Prepare(canonical, "nested/unknown.extension", false);
        using (var inert = WorkshopTree.Open(canonical, "nested/unknown.extension", fresh: true))
            inert.Write([1, 2, 3]);
        using (var inert = WorkshopTree.Open(canonical, "nested/unknown.extension", fresh: false))
            Require(inert.ReadByte() == 1, "The writer kept inert bytes in the original nested path");
        Reject(() => WorkshopTree.Open(canonical, "nested/unknown.extension", fresh: true).Dispose(), "Fresh output cannot truncate an existing file");
        WorkshopTree.Prepare(canonical, "nested/empty-directory", true);
        Require(Directory.Exists(Path.Combine(canonical, "nested", "empty-directory")), "Preserve explicit empty directories");
        WorkshopTree.Prepare(canonical, "nested/empty.bin", false);
        using (WorkshopTree.Open(canonical, "nested/empty.bin", fresh: true)) {}
        Require(new FileInfo(Path.Combine(canonical, "nested", "empty.bin")).Length == 0, "Preserve zero-byte files");
    }
    await using (var output = new MemoryStream())
    {
        await WorkshopPathPolicy.CopyBoundedAsync(new MemoryStream([1, 2, 3]), output, 3, 3, default);
        Require(output.ToArray().SequenceEqual(new byte[] {1, 2, 3}), "Copies byte-for-byte");
    }
    await File.WriteAllBytesAsync(file, [1]);
    Reject(() => WorkshopPathPolicy.RequireEmptyRoot(root), "Existing staging data re-used");

}
finally { Directory.Delete(root, true); }
Console.WriteLine("PASS bounded media, trust domains, staging and non-link destinations");

var largeSink = new CountingSink();
await WorkshopPathPolicy.CopyBoundedAsync(new GeneratedInput(large), largeSink, large, large, default);
Require(largeSink.Total == large, "A 650 MiB fresh synthetic transfer passes through bounded buffers");
try
{
    var limited = new CountingSink();
    await WorkshopPathPolicy.CopyBoundedAsync(new GeneratedInput(65537), limited, 65536, null, default);
    throw new Exception("Unknown input passed the actual-room grant");
}
catch (WorkshopSpaceException) {}
try
{
    var limited = new CountingSink(spaceFailureAfter: 65536);
    await WorkshopPathPolicy.CopyBoundedAsync(new GeneratedInput(65537), limited, 65537, null, default);
    throw new Exception("Disk-full error was ignored");
}
catch (IOException problem) when (WorkshopPathPolicy.IsStorageFailure(problem)) {}
try
{
    using var canceled = new CancellationTokenSource();
    canceled.Cancel();
    await WorkshopPathPolicy.CopyBoundedAsync(new GeneratedInput(65536), new CountingSink(), 65536, null, canceled.Token);
    throw new Exception("Cancellation was ignored");
}
catch (OperationCanceledException) {}
Console.WriteLine("PASS 650 MiB bounded synthetic transfer, unknown length, disk-full and cancellation");

sealed class GeneratedInput(ulong remaining) : MemoryStream
{
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        int count = (int)Math.Min(remaining, (ulong)buffer.Length);
        buffer.Span[..count].Clear();
        remaining -= (ulong)count;
        return ValueTask.FromResult(count);
    }
}
sealed class CountingSink(ulong? spaceFailureAfter = null) : MemoryStream
{
    public ulong Total { get; private set; }

    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        if (spaceFailureAfter is ulong limit && Total + (ulong)buffer.Length > limit)
            throw new IOException("Synthetic OS disk full", unchecked((int)0x80070070));
        Total += (ulong)buffer.Length;
        return ValueTask.CompletedTask;
    }
}
