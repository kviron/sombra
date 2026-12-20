using System.Buffers.Binary;
using System.IO.Pipes;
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
            if (args is ["--worker",var ww,var hh,var inputHandle,var outputHandle]) {
                var (width,height)=Frame.Dimensions(ww,hh);
                string work=Isolation.WorkerFolder();
                using var input=new AnonymousPipeClientStream(PipeDirection.In,inputHandle);
                using var output=new AnonymousPipeClientStream(PipeDirection.Out,outputHandle);
                Isolation.DisableInheritance(input.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(output.SafePipeHandle.DangerousGetHandle());
                return Renderer.Run(work,width,height,input,output);
            }
        } catch { }
        return 2;
    }
    static int Supervise(string envelope,int width,int height)
    {
        var payload=Package.ReadBounded(envelope);
        _=new Package(payload);
        using var commands=new AnonymousPipeServerStream(PipeDirection.Out,HandleInheritability.Inheritable);
        using var replies=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
        using var sandbox=new Isolation();
        File.WriteAllBytes(Path.Combine(sandbox.Work,"package.bin"),payload);
        sandbox.Start(width,height,commands.ClientSafePipeHandle.DangerousGetHandle(),replies.ClientSafePipeHandle.DangerousGetHandle());
        commands.DisposeLocalCopyOfClientHandle();
        replies.DisposeLocalCopyOfClientHandle();
        using var input=Console.OpenStandardInput();
        using var output=Console.OpenStandardOutput();
        uint[] ReadRoster() {
            int count=ReadNumber(replies);
            if(count is <1 or >4096) throw new InvalidDataException();
            return Enumerable.Range(0,count).Select(_=>checked((uint)ReadNumber(replies))).ToArray();
        }
        T Wait<T>(Func<T> read)=>Task.Run(read).WaitAsync(Deadline).GetAwaiter().GetResult();
        sandbox.Attest(Wait(ReadRoster));
        commands.WriteByte(1);
        Span<byte> length=stackalloc byte[4];
        while (Command(input) is string command) {
            if (command=="stop") return 0;
            int op=command=="frame"?2:command=="pause"?3:4;
            commands.WriteByte((byte)op);
            var reply=Wait(()=>{
                if(replies.ReadByte()!=op) throw new InvalidDataException();
                uint[] roster=ReadRoster();
                byte[]? data=null;
                if(op==2) {
                    int n=ReadNumber(replies);
                    if(n<45 || n>Frame.Bound(width,height)) throw new InvalidDataException();
                    data=new byte[n]; replies.ReadExactly(data);
                    Frame.Validate(data,width,height);
                }
                return (roster,data);
            });
            sandbox.Attest(reply.roster);
            if(reply.data is not byte[] frame) continue;
            BinaryPrimitives.WriteUInt32LittleEndian(length,(uint)frame.Length);
            output.Write(length); output.Write(frame); output.Flush();
        }
        return 0;
    }
    internal static int ReadNumber(Stream stream) {
        Span<byte> bytes=stackalloc byte[4];
        stream.ReadExactly(bytes);
        return BinaryPrimitives.ReadInt32LittleEndian(bytes);
    }
    internal static void WriteNumber(Stream stream,int value) {
        Span<byte> bytes=stackalloc byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(bytes,value);
        stream.Write(bytes);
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
}
