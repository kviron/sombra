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
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceCollection { [PreserveSig] int GetCount(out uint count); }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice {
      [PreserveSig] int Activate(ref Guid iid,uint clsctx,IntPtr activation,out IntPtr result);
      [PreserveSig] int OpenPropertyStore(uint mode,out IntPtr store);
      [PreserveSig] int GetId(out IntPtr id);
      [PreserveSig] int GetState(out uint state);
    }
    // WinRT ABI generated bindings: IGraphicsCaptureSessionStatics GUID and IsSupported.
    [DllImport("combase.dll")] static extern int RoInitialize(uint initType);
    [DllImport("combase.dll")] static extern void RoUninitialize();
    [DllImport("combase.dll", CharSet=CharSet.Unicode)] static extern int WindowsCreateString(string text,uint length,out IntPtr value);
    [DllImport("combase.dll")] static extern int WindowsDeleteString(IntPtr value);
    [DllImport("combase.dll")] static extern int RoGetActivationFactory(IntPtr className,ref Guid interfaceId,out IntPtr factory);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int IsSupportedCall(IntPtr self,out byte supported);
    public static int[] WgcCapability() {
      IntPtr name=IntPtr.Zero,factory=IntPtr.Zero;
      int initHr=RoInitialize(0), stage=1;
      bool uninit=initHr>=0;
      try {
        if(initHr<0 && initHr!=unchecked((int)0x80010106))return new int[]{-1,stage,initHr};
        stage=2;
        const string cls="Windows.Graphics.Capture.GraphicsCaptureSession";
        int hr=WindowsCreateString(cls,(uint)cls.Length,out name);
        if(hr<0)return new int[]{-1,stage,hr};
        stage=3;
        Guid iid=new Guid("2224A540-5974-49AA-B232-0882536F4CB5");
        hr=RoGetActivationFactory(name,ref iid,out factory);
        if(hr<0 || factory==IntPtr.Zero)return new int[]{-1,stage,hr};
        stage=4;
        IntPtr table=Marshal.ReadIntPtr(factory);
        IntPtr entry=Marshal.ReadIntPtr(table,IntPtr.Size*6); // IInspectable then IsSupported
        var method=(IsSupportedCall)Marshal.GetDelegateForFunctionPointer(entry,typeof(IsSupportedCall));
        byte supported;
        hr=method(factory,out supported);
        return new int[]{hr>=0?(supported!=0?1:0):-1,stage,hr};
      }catch(Exception ex){return new int[]{-1,stage,ex.HResult};}
      finally {
        if(factory!=IntPtr.Zero)Marshal.Release(factory);
        if(name!=IntPtr.Zero)WindowsDeleteString(name);
        if(uninit)RoUninitialize();
      }
    }
    public static int[] RenderMetadata() {
      object obj=null; IDeviceCollection devices=null; IDevice def=null;
      try {
        Type t=Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
        obj=Activator.CreateInstance(t);
        var e=(IDeviceEnumerator)obj;
        uint count=0,state=0;
        int enumHr=e.EnumAudioEndpoints(0,1,out devices);
        int countHr=(enumHr>=0 && devices!=null)?devices.GetCount(out count):unchecked((int)0x80004005);
        int defaultHr=e.GetDefaultAudioEndpoint(0,1,out def);
        int stateHr=defaultHr>=0 && def!=null ? def.GetState(out state):unchecked((int)0x80004005);
        int n=countHr>=0?checked((int)count):-1;
        int active=stateHr>=0 && (state&1)!=0?1:0;
        return new int[]{n,active,enumHr,countHr,defaultHr,stateHr,0};
      }catch(Exception ex){ return new int[]{-1,-1,-1,-1,-1,-1,ex.HResult}; }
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
$wgcProbe=[SombraCapabilityProbe]::WgcCapability()
$wgc=$null
if($wgcProbe[0] -eq 1){$wgc=$true}elseif($wgcProbe[0] -eq 0){$wgc=$false}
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
  audioEnumHResult=$render[2]
  audioCountHResult=$render[3]
  audioDefaultHResult=$render[4]
  audioStateHResult=$render[5]
  audioExceptionHResult=$render[6]
  wgcProbeStage=$wgcProbe[1]
  wgcHResult=$wgcProbe[2]
  audioServiceRunning=$audioService
  endpointBuilderRunning=$builder
  wgcIsSupported=$wgc
  capabilitiesCandidate=($build -ge 20348 -and $session -ne 0 -and $station -and $desk -eq 2 -and $protocol -eq 0 -and -not $remote -and $render[0] -gt 0 -and $render[1] -eq 1 -and $audioService -and $builder -and $wgc -eq $true)
  mediaCapturePerformed=$false
  physicalOrRedirectedAudioIsolationProven=$false
} | ConvertTo-Json -Compress
