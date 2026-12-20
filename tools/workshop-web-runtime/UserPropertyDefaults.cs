using System.Text;
using System.Text.Json;

internal static class UserPropertyDefaults
{
    const int Count = 64, StringBytes = 512;
    const double NumberBound = 1_000_000_000;

    static bool AllowedKey(string key) =>
        key.Length is > 0 and <= 64 &&
        key is not ("__proto__" or "constructor" or "prototype" or "hasownproperty") &&
        key.All(c => c is >= 'a' and <= 'z' or >= '0' and <= '9' or '_');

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
        foreach (var item in defaults.EnumerateObject()) {
            if (safe.Count >= Count) break;
            if (AllowedKey(item.Name) && Scalar(item.Value)) {
                safe.TryAdd(item.Name, new { value = item.Value });
            }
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
