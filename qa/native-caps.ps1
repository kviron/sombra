# CI capability inspection only; no media capture, playback, input or global changes.
[CmdletBinding()]
param([switch]$EphemeralQa)
$ErrorActionPreference = 'Stop'
if (-not $EphemeralQa -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:SOMBRA_EPHEMERAL_CAPTURE_QA -cne 'capability-only' -or
    -not $env:GITHUB_RUN_ID -or -not $env:RUNNER_TEMP) {
    throw 'Refusing probe: explicit GitHub-hosted Windows CI QA context required.'
}
$source = @"
using System;
using System.Runtime.InteropServices;
public static class SombraCapabilityProbe {
    [StructLayout(LayoutKind.Sequential)]
    struct UserObjectFlags { public int Inherit; public int Reserved; public uint Flags; }
    [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", EntryPoint="GetUserObjectInformationW", SetLastError=true)]
    static extern bool GetFlags(IntPtr h, int index, out UserObjectFlags data, uint length, out uint needed);
    [DllImport("user32.dll", EntryPoint="GetUserObjectInformationW", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool GetName(IntPtr h, int index, System.Text.StringBuilder data, uint length, out uint needed);
    [DllImport("user32.dll", SetLastError=true)]
    static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint desiredAccess);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("wtsapi32.dll", SetLastError=true)]
    static extern bool WTSQuerySessionInformation(IntPtr server, int session, int infoClass, out IntPtr data, out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr data);
    public static bool StationVisible() {
        UserObjectFlags f; uint n;
        return GetFlags(GetProcessWindowStation(),1,out f,(uint)Marshal.SizeOf(typeof(UserObjectFlags)),out n) &&
               (f.Flags & 1)!=0;
    }
    static string Name(IntPtr h) {
       var s=new System.Text.StringBuilder(256); uint n;
       return h!=IntPtr.Zero && GetName(h,2,s,512,out n)?s.ToString():null;
    }
    public static int InputDesktopState() {
        // Metadata permission only (DESKTOP_READOBJECTS), never switch or send input.
        IntPtr d=OpenInputDesktop(0,false,1);
        if(d==IntPtr.Zero) return 0;
        try {
            string a=Name(d), b=Name(GetThreadDesktop(GetCurrentThreadId()));
            return a!=null && a==b ? 2 : 1;
        } finally { CloseDesktop(d); }
    }
    public static bool RemoteSession() { return GetSystemMetrics(0x1000)!=0; }
    public static int Protocol(int id) {
        IntPtr p; int n;
        if(!WTSQuerySessionInformation(IntPtr.Zero,id,16,out p,out n)) return -1;
        try { return n>=2 ? Marshal.ReadInt16(p) : -1; }
        finally { WTSFreeMemory(p); }
    }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceEnumerator {
      [PreserveSig] int EnumAudioEndpoints(int flow,uint mask,out IDeviceCollection devices);
      [PreserveSig] int GetDefaultAudioEndpoint(int flow,int role,out IDevice device);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-C0A9121F86A5"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceCollection { [PreserveSig] int GetCount(out uint count); }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice {
      [PreserveSig] int Activate(ref Guid iid,uint clsctx,IntPtr activation,out IntPtr result);
      [PreserveSig] int OpenPropertyStore(uint mode,out IntPtr store);
      [PreserveSig] int GetId(out IntPtr id);
      [PreserveSig] int GetState(out uint state);
    }
    public static int[] RenderMetadata() {
      object obj=null; IDeviceCollection devices=null; IDevice def=null;
      try {
        Type t=Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
        obj=Activator.CreateInstance(t);
        var e=(IDeviceEnumerator)obj;
        uint count; uint state;
        int n=e.EnumAudioEndpoints(0,1,out devices)>=0 && devices!=null &&
          devices.GetCount(out count)>=0 ? checked((int)count) : -1;
        bool active=e.GetDefaultAudioEndpoint(0,1,out def)>=0 && def!=null &&
          def.GetState(out state)>=0 && (state&1)!=0;
        return new int[]{n,active?1:0};
      }catch{ return new int[]{-1,-1}; }
      finally {
        if(def!=null) Marshal.ReleaseComObject(def);
        if(devices!=null) Marshal.ReleaseComObject(devices);
        if(obj!=null) Marshal.ReleaseComObject(obj);
      }
    }
}
"@
Add-Type -TypeDefinition $source
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$station = [SombraCapabilityProbe]::StationVisible()
$desk = [SombraCapabilityProbe]::InputDesktopState()
$protocol = [SombraCapabilityProbe]::Protocol($session)
$remote = [SombraCapabilityProbe]::RemoteSession() -or $protocol -gt 0
$render=[SombraCapabilityProbe]::RenderMetadata()
$audioService=(Get-Service AudioSrv -ErrorAction SilentlyContinue).Status -eq 'Running'
$builder=(Get-Service AudioEndpointBuilder -ErrorAction SilentlyContinue).Status -eq 'Running'
$build=[Environment]::OSVersion.Version.Build
$wgc=$null
try {
    # WinRT projection via Windows PowerShell, not the .NET Core PowerShell host.
    $winps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $result=& $winps -NoProfile -NonInteractive -Command '$ErrorActionPreference="Stop"; try {[void][Windows.Graphics.Capture.GraphicsCaptureSession,Windows.Graphics.Capture,ContentType=WindowsRuntime]; if([Windows.Graphics.Capture.GraphicsCaptureSession]::IsSupported()){"yes"}else{"no"}}catch{"unavailable"}' 2>$null
    if ($result -eq 'yes') {$wgc=$true} elseif ($result -eq 'no') {$wgc=$false}
} catch { }
# OSVersion manifest may report 6.x on some hosts; registry build only, no identifying data.
$reg=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name CurrentBuildNumber).CurrentBuildNumber
if ($reg -match '^\d+$') { $build=[int]$reg }
[ordered]@{
  schema=1
  windowsBuild=$build
  processLoopbackBuildSupported=($build -ge 20348)
  interactiveSession=($session -ne 0)
  windowStationVisible=$station
  inputDesktopAvailable=($desk -gt 0)
  inputDesktopMatchesThread=($desk -eq 2)
  remoteSessionReported=$remote
  sessionProtocolKnown=($protocol -ge 0)
  activeRenderEndpointCount=$render[0]
  defaultRenderEndpointActive=($render[1] -eq 1)
  audioServiceRunning=$audioService
  endpointBuilderRunning=$builder
  wgcIsSupported=$wgc
  capabilitiesCandidate=($build -ge 20348 -and $session -ne 0 -and $station -and $desk -eq 2 -and $protocol -eq 0 -and -not $remote -and $render[0] -gt 0 -and $render[1] -eq 1 -and $audioService -and $builder -and $wgc -eq $true)
  mediaCapturePerformed=$false
  physicalOrRedirectedAudioIsolationProven=$false
} | ConvertTo-Json -Compress
