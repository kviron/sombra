using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.Text;

internal static class Program
{
    internal static readonly TimeSpan Deadline = TimeSpan.FromSeconds(18);
    [STAThread] static int Main(string[] args)
    {
        try {
            if (args is ["--supervise",var envelope,var w,var h]) {
                var (width,height)=Frame.Dimensions(w,h);
                return Supervise(envelope,width,height);
            }
            if (args is ["--worker",var ww,var hh]) {
                var (width,height)=Frame.Dimensions(ww,hh);
                return Renderer.Run(Isolation.WorkerFolder(),width,height);
            }
        } catch { }
        return 2;
    }
    static int Supervise(string envelope,int width,int height)
    {
        var payload=Package.ReadBounded(envelope);
        _=new Package(payload);
        using var sandbox=new Isolation();
        string work=sandbox.Work;
        File.WriteAllBytes(Path.Combine(work,"package.bin"),payload);
        sandbox.Start(width,height);
        WaitFor(sandbox,()=>File.Exists(Path.Combine(work,"ready.proof")));
        sandbox.Attest(ReadPids(work,"ready.proof"));
        File.WriteAllBytes(Path.Combine(work,"approved"),[]);
        using var input=Console.OpenStandardInput();
        using var output=Console.OpenStandardOutput();
        long sequence=0;
        Span<byte> length=stackalloc byte[4];
        while (Command(input) is string command) {
            if (command=="stop") return 0;
            string seq=checked(++sequence).ToString(CultureInfo.InvariantCulture);
            Put(work,"command.txt",Encoding.ASCII.GetBytes(seq+" "+command));
            WaitFor(sandbox,()=>TryGet(work,"ack.txt",32)==seq);
            sandbox.Attest(ReadPids(work,"processes.txt"));
            if (command!="frame") continue;
            using var png=File.OpenRead(Path.Combine(work,"frame.png"));
            if (png.Length>Frame.Bound(width,height) || png.Length<45) throw new InvalidDataException();
            byte[] data=new byte[(int)png.Length];
            png.ReadExactly(data);
            Frame.Validate(data,width,height);
            BinaryPrimitives.WriteUInt32LittleEndian(length,(uint)data.Length);
            output.Write(length); output.Write(data); output.Flush();
        }
        return 0;
    }
    static string? Command(Stream input)
    {
        Span<byte> buffer=stackalloc byte[8];
        for (int i=0;i<buffer.Length;i++) {
            int b=input.ReadByte();
            if (b<0 && i==0) return null;
            if (b==10) {
                string cmd=Encoding.ASCII.GetString(buffer[..i]);
                return cmd is "frame" or "pause" or "resume" or "stop" ? cmd : throw new InvalidDataException();
            }
            if (b is <'a' or >'z') throw new InvalidDataException();
            buffer[i]=(byte)b;
        }
        throw new InvalidDataException();
    }
    static void WaitFor(Isolation sandbox,Func<bool> predicate)
    {
        var clock=Stopwatch.StartNew();
        while (clock.Elapsed<Deadline && sandbox.Alive) {
            if (predicate()) return;
            Thread.Sleep(15);
        }
        throw new TimeoutException();
    }
    static uint[] ReadPids(string root,string name) => (TryGet(root,name,65536) ?? throw new InvalidDataException())
        .Split('\n',StringSplitOptions.RemoveEmptyEntries).Select(x=>uint.Parse(x,CultureInfo.InvariantCulture)).ToArray();
    internal static string? TryGet(string root,string name,int max)
    {
        string path=Path.Combine(root,name);
        if (!File.Exists(path)) return null;
        using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete);
        if (file.Length>max) throw new InvalidDataException();
        byte[] bytes=new byte[(int)file.Length];
        file.ReadExactly(bytes);
        return Encoding.ASCII.GetString(bytes);
    }
    internal static void Put(string root,string name,byte[] bytes)
    {
        string path=Path.Combine(root,name), scratch=path+".tmp";
        File.WriteAllBytes(scratch,bytes);
        File.Move(scratch,path,true);
    }
}
