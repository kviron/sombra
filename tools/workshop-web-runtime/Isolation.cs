using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

internal sealed class Isolation : IDisposable
{
    const string WorkName = "SombraWallpaper";
    readonly string profile = "SombraWorkshopWeb." + Guid.NewGuid().ToString("N");
    nint sid, job;
    Proc proc;
    bool created;
    internal string Work { get; private set; } = "";
    string Sid => new SecurityIdentifier(sid).Value;
    internal bool Alive => proc.Process != 0 && WaitForSingleObject(proc.Process, 0) == 258;
    internal Isolation()
    {
        try {
            Marshal.ThrowExceptionForHR(CreateAppContainerProfile(profile, "Sombra isolated wallpaper", "Temporary view for one wallpaper", 0, 0, out sid));
            created = true;
            Work = Path.Combine(Folder(Sid), WorkName);
            Directory.CreateDirectory(Work);
            var aclInfo = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"icacls.exe")) { UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true, RedirectStandardError=true };
            aclInfo.ArgumentList.Add(Work); aclInfo.ArgumentList.Add("/grant"); aclInfo.ArgumentList.Add("*"+Sid+":(OI)(CI)(M)");
            using var acl = Process.Start(aclInfo) ?? throw new InvalidOperationException();
            if (!acl.WaitForExit(5000)) { acl.Kill(); throw new InvalidOperationException(); }
            Require(acl.ExitCode==0);
        } catch { Dispose(); throw; }
    }
    static string Folder(string principal)
    {
        Marshal.ThrowExceptionForHR(GetAppContainerFolderPath(principal, out nint value));
        try { return Marshal.PtrToStringUni(value) ?? throw new InvalidOperationException(); }
        finally { Marshal.FreeCoTaskMem(value); }
    }
    internal static string WorkerFolder()
    {
        using var current=Process.GetCurrentProcess();
        string principal = Principal(current.Handle);
        return Path.Combine(Folder(principal),WorkName);
    }
    internal void Start(int width, int height, nint input, nint output, nint spectrum, nint interest, nint media, nint mediaInterest)
    {
        string own = Environment.ProcessPath ?? throw new InvalidOperationException();
        Require(Path.GetFileName(own) == "SombraWorkshopWeb.exe");
        string source = Path.GetDirectoryName(own)!;
        string exe=Path.Combine(Work,"SombraWorkshopWeb.exe");
        File.Copy(own,exe);
#if DEBUG
        foreach (var name in new[]{"SombraWorkshopWeb.dll","SombraWorkshopWeb.deps.json","SombraWorkshopWeb.runtimeconfig.json",
                "Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll","runtimes/win-x64/native/WebView2Loader.dll"}) {
            string from=Path.Combine(source,name);
            if (!File.Exists(from)) continue;
            string dest=Path.Combine(Work,name);
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Copy(from,dest);
        }
#endif
        string home=Directory.CreateDirectory(Path.Combine(Work,"home")).FullName;
        string temp=Directory.CreateDirectory(Path.Combine(Work,"Temp")).FullName;
        string system=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var variables = new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
            ["APPDATA"]=home, ["LOCALAPPDATA"]=home, ["USERPROFILE"]=home,
            ["PATH"]=Environment.SystemDirectory, ["SYSTEMROOT"]=system, ["SYSTEMDRIVE"]=Path.GetPathRoot(system)!.TrimEnd('\\'),
            ["TEMP"]=temp, ["TMP"]=temp, ["DOTNET_BUNDLE_EXTRACT_BASE_DIR"]=temp,
#if DEBUG
            ["DOTNET_ROOT"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"dotnet"),
#endif
        };
        nint block=0, list=0, capability=0, handles=0;
        bool initialized=false, assigned=false;
        try {
            block=Marshal.StringToHGlobalUni(string.Join('\0',variables.Select(p=>p.Key+"="+p.Value))+"\0\0");
            nuint size=0;
            InitializeProcThreadAttributeList(0,2,0,ref size);
            Require(size!=0);
            list=Marshal.AllocHGlobal((nint)size);
            Require(InitializeProcThreadAttributeList(list,2,0,ref size));
            initialized=true;
            capability=Marshal.AllocHGlobal(Marshal.SizeOf<SecurityCaps>());
            Marshal.StructureToPtr(new SecurityCaps{Sid=sid},capability,false);
            Require(UpdateProcThreadAttribute(list,0,0x20009,capability,(nuint)Marshal.SizeOf<SecurityCaps>(),0,0));
            handles=Marshal.AllocHGlobal(IntPtr.Size*6);
            Marshal.Copy(new nint[]{input,output,spectrum,interest,media,mediaInterest},0,handles,6);
            Require(UpdateProcThreadAttribute(list,0,0x20002,handles,(nuint)(IntPtr.Size*6),0,0));
            var startup=new StartupEx{Startup=new Startup{Size=(uint)Marshal.SizeOf<StartupEx>()},List=list};
            var cmd=new StringBuilder(FormattableString.Invariant($"\"{exe}\" --worker {width} {height} {input} {output} {spectrum} {interest} {media} {mediaInterest}"));
            job=CreateJobObjectW(0,null);
            Require(job!=0);
            JobLimits limits = new() { Basic = new BasicLimits { Flags=0x2000 }};
            Require(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf<JobLimits>()));
            Require(CreateProcessW(exe,cmd,0,0,true,0x08080404,block,Work,ref startup,out proc));
            Require(Principal(proc.Process)==Sid);
            Require(AssignProcessToJobObject(job,proc.Process));
            assigned=true;
            Require(ResumeThread(proc.Thread)!=uint.MaxValue);
        } catch {
            if (proc.Process!=0 && !assigned) TerminateProcess(proc.Process,1);
            throw;
        } finally {
            if (initialized) DeleteProcThreadAttributeList(list);
            Marshal.FreeHGlobal(handles); Marshal.FreeHGlobal(list); Marshal.FreeHGlobal(block); Marshal.FreeHGlobal(capability);
        }
    }
    internal void Attest(uint[] observed)
    {
        Require(Alive && observed.Length != 0);
        var roster=new HashSet<uint>();
        // Fixed process-query budget bounds only OS bookkeeping, not inputs or content.
        const int Capacity=4096, Bytes=8+Capacity*8;
        nint memory=Marshal.AllocHGlobal(Bytes);
        try {
            Require(QueryInformationJobObject(job,3,memory,Bytes,out _));
            int assigned=Marshal.ReadInt32(memory), count=Marshal.ReadInt32(memory,4);
            Require(count>0 && count<=Capacity && count==assigned);
            for (int i=0;i<count;i++) roster.Add(checked((uint)Marshal.ReadIntPtr(memory,8+i*IntPtr.Size).ToInt64()));
        } finally { Marshal.FreeHGlobal(memory); }
        Require(roster.Contains(proc.Pid) && observed.All(roster.Contains));
        foreach(uint pid in roster) {
            nint process=OpenProcess(0x1000,false,pid);
            Require(process!=0);
            try { Require(IsProcessInJob(process,job,out bool member) && member && Principal(process)==Sid); }
            finally { CloseHandle(process); }
        }
    }
    // Only the supervisor can issue this bound identity, after its normal process attestation.
    // The pinned process handle supplies the creation time; a PID or title alone never authorizes capture.
    internal (uint Pid, ulong Created) VerifyRenderWindow(nint hwnd, int width, int height)
    {
        Require(hwnd!=0 && Alive && GetAncestor(hwnd,2)==hwnd);
        uint thread=GetWindowThreadProcessId(hwnd,out uint owner);
        Require(thread!=0 && owner==proc.Pid && GetProcessId(proc.Process)==owner);
        Require(IsProcessInJob(proc.Process,job,out bool member) && member && Principal(proc.Process)==Sid);
        Require(GetProcessTimes(proc.Process,out var created,out _,out _,out _));
        Require(GetClientRect(hwnd,out var rect) && rect.Right-rect.Left==width && rect.Bottom-rect.Top==height);
        Require(Alive && GetWindowThreadProcessId(hwnd,out uint stillOwner)==thread && stillOwner==owner);
        return (owner, ((ulong)created.High<<32)|created.Low);
    }

    internal static string CheckToken(uint pid)
    {
        nint process=OpenProcess(0x1000,false,pid);
        Require(process!=0);
        try { return Principal(process); } finally { CloseHandle(process); }
    }
    static string Principal(nint process)
    {
        Require(OpenProcessToken(process,8,out nint token));
        try {
            Require(ReadTokenUInt(token,29,out uint ac,4,out _) && ac==1);
            string principal=ReadToken(token,31,(data,n)=> new SecurityIdentifier(Marshal.ReadIntPtr(data)).Value);
            ReadToken(token,30,(data,n)=> {
                int count=Marshal.ReadInt32(data);
                Require(count==0);
                return 0;
            });
            return principal;
        } finally { CloseHandle(token); }
    }
    static T ReadToken<T>(nint token, int kind, Func<nint,int,T> get)
    {
        ReadTokenBuffer(token,kind,0,0,out uint n);
        Require(n>=4 && n<=32768);
        nint value=Marshal.AllocHGlobal((int)n);
        try { Require(ReadTokenBuffer(token,kind,value,n,out _)); return get(value,(int)n); }
        finally { Marshal.FreeHGlobal(value); }
    }
    internal static void DisableInheritance(nint handle) => Require(SetHandleInformation(handle,1,0));
    internal static void Require(bool good) { if (!good) throw new InvalidOperationException(); }
    public void Dispose()
    {
        if (job!=0) { TerminateJobObject(job,1); CloseHandle(job); job=0; }
        if (proc.Process!=0) { WaitForSingleObject(proc.Process,1000); CloseHandle(proc.Process); proc.Process=0; }
        if (proc.Thread!=0) { CloseHandle(proc.Thread); proc.Thread=0; }
        if (sid!=0) { FreeSid(sid); sid=0; }
        if (created) {
            created=false;
            for (int i=0;i<30;i++) { if(DeleteAppContainerProfile(profile)==0) return; Thread.Sleep(100); }
        }
    }
    [StructLayout(LayoutKind.Sequential)] struct SecurityCaps { public nint Sid,Caps; public uint Count,Reserved; }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup {
        public uint Size; public string? Reserved,Desktop,Title; public uint X,Y,XSize,YSize,XCount,YCount,Fill,Flags;
        public ushort Show,Reserved2; public nint ReservedPtr,StdIn,StdOut,StdErr;
    }
    [StructLayout(LayoutKind.Sequential)] struct StartupEx { public Startup Startup; public nint List; }
    [StructLayout(LayoutKind.Sequential)] struct NativeTime { public uint Low,High; }
    [StructLayout(LayoutKind.Sequential)] struct NativeRect { public int Left,Top,Right,Bottom; }
    [DllImport("kernel32.dll")] static extern uint GetProcessId(nint process);
    [DllImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool GetProcessTimes(nint process,out NativeTime created,out NativeTime exited,out NativeTime kernel,out NativeTime user);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd,out uint pid);
    [DllImport("user32.dll")] static extern nint GetAncestor(nint hwnd,uint flags);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool GetClientRect(nint hwnd,out NativeRect rect);

    [StructLayout(LayoutKind.Sequential)] struct Proc { public nint Process,Thread; public uint Pid,Tid; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
        public long ProcessTime,JobTime; public uint Flags; public nuint MinimumWorkingSet,MaximumWorkingSet;
        public uint ActiveProcessLimit; public nuint Affinity; public uint PriorityClass,SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct JobLimits {
        public BasicLimits Basic; public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes;
        public nuint ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory;
    }
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string n,string d,string desc,nint caps,uint count,out nint sid);
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string n);
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int GetAppContainerFolderPath(string sid,out nint folder);
    [DllImport("advapi32.dll")] static extern nint FreeSid(nint sid);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(nint list,int count,uint flags,ref nuint size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(nint list,uint flags,nint key,nint value,nuint size,nint prev,nint ret);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(nint list);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string exe,StringBuilder args,nint pa,nint ta,bool inherit,uint flags,nint env,string cwd,ref StartupEx info,out Proc proc);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern nint CreateJobObjectW(nint attrs,string? name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(nint job,int kind,ref JobLimits limits,uint len);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(nint job,int kind,nint limits,uint len,out uint actual);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(nint job,nint process);
    [DllImport("kernel32.dll")] static extern bool TerminateJobObject(nint job,uint code);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(nint process,uint code);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(nint handle,uint mask,uint flags);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(nint handle);
    [DllImport("kernel32.dll")] static extern uint ResumeThread(nint thread);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(nint handle,uint ms);
    [DllImport("kernel32.dll")] static extern nint OpenProcess(uint rights,bool inherit,uint pid);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(nint process,nint job,out bool belongs);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(nint proc,uint access,out nint token);
    [DllImport("advapi32.dll",EntryPoint="GetTokenInformation",SetLastError=true)] static extern bool ReadTokenBuffer(nint token,int type,nint value,uint length,out uint needed);
    [DllImport("advapi32.dll",EntryPoint="GetTokenInformation",SetLastError=true)] static extern bool ReadTokenUInt(nint token,int type,out uint value,uint length,out uint needed);
}
