using System.Runtime.InteropServices;

// Used only by the trusted supervisor, on its dedicated MTA thread. No raw samples
// escape this class and the in-memory ring in AudioSpectrum.
internal sealed class AudioLoopback : IDisposable
{
    const int Shared = 0, Render = 0, ConsoleRole = 0, InprocServer = 1;
    const uint Loopback = 0x20000, Silent = 2, Discontinuity = 1;
    static readonly Guid DeviceEnumeratorClass = new("BCDE0395-E52F-467C-8E3D-C4579291692E");
    static readonly Guid Pcm = new("00000001-0000-0010-8000-00AA00389B71");
    static readonly Guid Float = new("00000003-0000-0010-8000-00AA00389B71");
    readonly DeviceEnumerator devices;
    AudioClient? client;
    CaptureClient? capture;
    string? endpoint;
    int sampleRate, stride, sampleBytes, channels;
    bool floating;

    internal AudioLoopback() =>
        devices = (DeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(DeviceEnumeratorClass, true)!)!;

    // Calls are serialized on the same thread, including GetBuffer and ReleaseBuffer.
    internal void Refresh(AudioSpectrum spectrum)
    {
        Check(devices.GetDefaultAudioEndpoint(Render, ConsoleRole, out var device));
        try {
            Check(device.GetId(out nint value));
            string id;
            try { id = Marshal.PtrToStringUni(value) ?? throw new InvalidDataException(); }
            finally { Marshal.FreeCoTaskMem(value); }
            if (client is not null && id == endpoint) return;
            Close();
            spectrum.Reset();
            var audioGuid = typeof(AudioClient).GUID;
            Check(device.Activate(ref audioGuid, InprocServer, 0, out object audio));
            client = (AudioClient)audio;
            Check(client.GetMixFormat(out nint wave));
            try {
                ReadFormat(wave);
                Check(client.Initialize(Shared, Loopback, 1_000_000, 0, wave, 0));
            } finally { Marshal.FreeCoTaskMem(wave); }
            var captureGuid = typeof(CaptureClient).GUID;
            Check(client.GetService(ref captureGuid, out object service));
            capture = (CaptureClient)service;
            Check(client.Start());
            endpoint = id;
        } finally { Release(device); }
    }

    internal void Drain(AudioSpectrum spectrum, long now)
    {
        if (capture is null) return;
        // Bound each pass even if a driver keeps producing buffers while we drain.
        for (int packet = 0; packet < 16; packet++) {
            Check(capture.GetNextPacketSize(out uint available));
            if (available == 0) break;
            Check(capture.GetBuffer(out nint pcm, out uint frames, out uint flags, out _, out _));
            try {
                if ((flags & Discontinuity) != 0) spectrum.Reset();
                if (frames > sampleRate || ((flags & Silent) == 0 && pcm == 0)) throw new InvalidDataException();
                for (int i = 0; i < frames; i++) {
                    int offset = i * stride;
                    float left = (flags & Silent) != 0 ? 0 : ReadSample(pcm, offset);
                    float right = (flags & Silent) != 0 || channels == 1 ? left : ReadSample(pcm, offset + sampleBytes);
                    spectrum.Add(left, right, sampleRate, now);
                }
            } finally { Check(capture.ReleaseBuffer(frames)); }
        }
    }

    float ReadSample(nint data, int offset)
    {
        if (floating) return BitConverter.Int32BitsToSingle(Marshal.ReadInt32(data, offset));
        return sampleBytes switch {
            2 => Marshal.ReadInt16(data, offset) / 32768f,
            3 => ((Marshal.ReadByte(data, offset) << 8) | (Marshal.ReadByte(data, offset + 1) << 16) |
                (Marshal.ReadByte(data, offset + 2) << 24)) / 2147483648f,
            4 => Marshal.ReadInt32(data, offset) / 2147483648f,
            _ => 0
        };
    }

    void ReadFormat(nint wave)
    {
        if (wave == 0) throw new InvalidDataException();
        int tag = (ushort)Marshal.ReadInt16(wave), bits = (ushort)Marshal.ReadInt16(wave, 14);
        channels = (ushort)Marshal.ReadInt16(wave, 2);
        sampleRate = Marshal.ReadInt32(wave, 4);
        stride = (ushort)Marshal.ReadInt16(wave, 12);
        sampleBytes = bits / 8;
        Guid subtype = tag == 0xfffe && Marshal.ReadInt16(wave, 16) >= 22
            ? Marshal.PtrToStructure<Guid>(wave + 24)
            : tag == 1 ? Pcm : tag == 3 ? Float : Guid.Empty;
        floating = subtype == Float;
        if (channels is < 1 or > 32 || sampleRate is < 8000 or > 384000 || stride != channels * sampleBytes ||
            (floating ? bits != 32 : subtype != Pcm || bits is not (16 or 24 or 32)))
            throw new InvalidDataException();
    }

    public void Dispose()
    {
        Close();
        Release(devices);
    }

    void Close()
    {
        endpoint = null;
        if (client is not null) _ = client.Stop();
        if (capture is not null) Release(capture);
        if (client is not null) Release(client);
        capture = null;
        client = null;
    }

    static void Release(object value) => Marshal.ReleaseComObject(value);
    static void Check(int result) => Marshal.ThrowExceptionForHR(result);

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface DeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int flow, uint mask, out nint collection);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, [MarshalAs(UnmanagedType.Interface)] out Device device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Device
    {
        [PreserveSig] int Activate(ref Guid iid, uint context, nint parameters, [MarshalAs(UnmanagedType.IUnknown)] out object value);
        [PreserveSig] int OpenPropertyStore(uint access, out nint store);
        [PreserveSig] int GetId(out nint id);
    }
    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface AudioClient
    {
        [PreserveSig] int Initialize(int mode, uint flags, long duration, long period, nint format, nint session);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint frames);
        [PreserveSig] int IsFormatSupported(int mode, nint format, out nint closest);
        [PreserveSig] int GetMixFormat(out nint format);
        [PreserveSig] int GetDevicePeriod(out long normal, out long minimum);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(nint eventHandle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object value);
    }
    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface CaptureClient
    {
        [PreserveSig] int GetBuffer(out nint data, out uint frames, out uint flags, out ulong devicePosition, out ulong clockPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }
}
