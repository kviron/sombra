using System.Text;
using System.Text.Json;

internal static class UserPropertyDefaults
{
    // Match the derived map budget, not the source manifest, in properties.rs.
    const int MapBytes = 64 * 1024, EntryBytes = 32, StringBytes = 512;
    const double NumberBound = 1_000_000_000;

    static bool AllowedKey(string key) =>
        key.Length is > 0 and <= 64 &&
        key.All(c => c is >= 'a' and <= 'z' or >= 'A' and <= 'Z' or >= '0' and <= '9' or '_') &&
        key.ToLowerInvariant() is not ("__proto__" or "constructor" or "prototype" or "hasownproperty"
            or "tostring" or "tolocalestring" or "valueof" or "isprototypeof" or "propertyisenumerable"
            or "__definegetter__" or "__definesetter__" or "__lookupgetter__" or "__lookupsetter__");

    static bool Scalar(JsonElement value) => value.ValueKind switch {
        JsonValueKind.True or JsonValueKind.False => true,
        JsonValueKind.Number => value.TryGetDouble(out double n) && double.IsFinite(n) && Math.Abs(n) <= NumberBound,
        JsonValueKind.String => value.GetString() is string text && Encoding.UTF8.GetByteCount(text) <= StringBytes &&
            text.All(c => !char.IsControl(c) || c is '\t' or '\r' or '\n'),
        _ => false
    };

    internal static string? Script(JsonElement envelope)
    {
        if (!envelope.TryGetProperty("property_defaults", out var defaults) ||
            defaults.ValueKind != JsonValueKind.Object) return null;
        var safe = new Dictionary<string, object>(StringComparer.Ordinal);
        int remaining = MapBytes;
        foreach (var item in defaults.EnumerateObject()) {
            if (!AllowedKey(item.Name) || safe.ContainsKey(item.Name) || !Scalar(item.Value)) continue;
            int textBytes = item.Value.ValueKind == JsonValueKind.String
                ? Encoding.UTF8.GetByteCount(item.Value.GetString()!) : 0;
            remaining -= EntryBytes + item.Name.Length + textBytes;
            // Do not seed an order-dependent subset when the map cannot fit.
            if (remaining < 0) return null;
            safe.Add(item.Name, new { value = item.Value });
        }
        if (safe.Count == 0) return null;

        // Only this bounded, typed JSON is embedded in an isolated JS bootstrap.
        // Do not interpolate it into HTML or expose a host object or host event.
        return $$"""
            (() => {
                const defaults = {{JsonSerializer.Serialize(safe)}};
                const microtask = queueMicrotask.bind(window);
                let listener, scheduled = false, delivered = false;
                const schedule = () => {
                    if (scheduled || delivered) return;
                    scheduled = true;
                    microtask(() => {
                        scheduled = false;
                        const target = listener;
                        try {
                            const apply = target?.applyUserProperties;
                            if (typeof apply !== 'function') return;
                            delivered = true;
                            Reflect.apply(apply, target, [defaults]);
                        } catch {}
                    });
                };
                Object.defineProperty(window, 'wallpaperPropertyListener', {
                    configurable: true,
                    enumerable: true,
                    get() { schedule(); return listener; },
                    set(value) { listener = value; schedule(); }
                });
            })();
            """;
    }
}
