using DepotDownloader;
using System.Text;
static void Check(bool success, string name) { if (!success) throw new Exception(name); }
var root = args[1];
var store = new WorkshopSessionStore(root);
var dummy = new WorkshopSessionStore.Credential("sombra_synthetic_account", "not-a-Steam-credential-0000000");
var disk = Path.Combine(root, ".steam-workshop-session.dpapi");
if (args[0] == "write")
{
    Check(store.Load() is null, "empty store");
    Check(store.Save(dummy), "save fixture");
    Check(File.Exists(disk), "stored fixture");
    var bytes = File.ReadAllBytes(disk);
    Check(!Encoding.UTF8.GetString(bytes).Contains(dummy.RefreshToken), "must not store a clear token");
    Check(!Encoding.UTF8.GetString(bytes).Contains(dummy.AccountName), "must not store a clear account");
}
else
{
    Check(store.Load() == dummy, "another process can recover");
    Check(store.Save(dummy with { RefreshToken = dummy.RefreshToken + "new" }), "atomic replace");
    Check(store.Load()?.RefreshToken.EndsWith("new") == true, "replacement loaded");
    File.WriteAllBytes(disk, [0,1,2,3]);
    Check(store.Load() is null, "corruption fails closed");
    Check(store.Save(dummy), "fresh QR can replace corrupt store");
    store.Clear();
    Check(!File.Exists(disk) && store.Load() is null, "rejection clear");
}
Console.WriteLine("Synthetic Workshop session check passed");