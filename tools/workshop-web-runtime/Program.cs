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
                return Supervise(envelope,width,height,false);
            }
            if (args is ["--supervise-wgc-probe",var probeEnvelope,var probeWidth,var probeHeight]) {
                var (width,height)=Frame.Dimensions(probeWidth,probeHeight);
                return Supervise(probeEnvelope,width,height,true);
            }
            if (args is ["--worker",var ww,var hh,var inputHandle,var outputHandle,var spectrumHandle,var interestHandle,var mediaHandle,var mediaInterestHandle]) {
                var (width,height)=Frame.Dimensions(ww,hh);
                string work=Isolation.WorkerFolder();
                using var input=new AnonymousPipeClientStream(PipeDirection.In,inputHandle);
                using var output=new AnonymousPipeClientStream(PipeDirection.Out,outputHandle);
                using var spectrum=new AnonymousPipeClientStream(PipeDirection.In,spectrumHandle);
                using var interest=new AnonymousPipeClientStream(PipeDirection.Out,interestHandle);
                using var media=new AnonymousPipeClientStream(PipeDirection.In,mediaHandle);
                using var mediaInterest=new AnonymousPipeClientStream(PipeDirection.Out,mediaInterestHandle);
                Isolation.DisableInheritance(media.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(mediaInterest.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(spectrum.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(interest.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(input.SafePipeHandle.DangerousGetHandle());
                Isolation.DisableInheritance(output.SafePipeHandle.DangerousGetHandle());
                return Renderer.Run(work,width,height,input,output,spectrum,interest,media,mediaInterest);
            }
        } catch { }
        return 2;
    }
    static int Supervise(string envelope,int width,int height,bool allowWindowIdentity)
    {
        var payload=Package.ReadBounded(envelope);
        _=new Package(payload);
        using var commands=new AnonymousPipeServerStream(PipeDirection.Out,HandleInheritability.Inheritable);
        using var replies=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
        using var spectrum=new AnonymousPipeServerStream(PipeDirection.Out,HandleInheritability.Inheritable);
        using var interest=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
        using var mediaOut=new AnonymousPipeServerStream(PipeDirection.Out,HandleInheritability.Inheritable);
        using var mediaIn=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
        using var sandbox=new Isolation();
        File.WriteAllBytes(Path.Combine(sandbox.Work,"package.bin"),payload);
        sandbox.Start(width,height,commands.ClientSafePipeHandle.DangerousGetHandle(),replies.ClientSafePipeHandle.DangerousGetHandle(),
            spectrum.ClientSafePipeHandle.DangerousGetHandle(),interest.ClientSafePipeHandle.DangerousGetHandle(),
            mediaOut.ClientSafePipeHandle.DangerousGetHandle(),mediaIn.ClientSafePipeHandle.DangerousGetHandle());
        mediaOut.DisposeLocalCopyOfClientHandle();
        mediaIn.DisposeLocalCopyOfClientHandle();
        spectrum.DisposeLocalCopyOfClientHandle();
        interest.DisposeLocalCopyOfClientHandle();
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
        using var audio=new AudioSupervisor(spectrum,interest);
        var mediaSource=new MediaSource();
        using var media=new MediaSupervisor(mediaOut,mediaIn,mediaSource.Read,mediaSource.Reset);
        bool paused=false;
        Span<byte> length=stackalloc byte[4];
        while (Command(input) is (int op,int x,int y,long deadline)) {
            if (op==0) return 0;
            if (op==11) { media.Permit(paused ? 0 : deadline); continue; }
            if (op==10) { audio.Permit(paused ? 0 : deadline); continue; }
            if (op is 3 or 4) {
                paused=op==3;
                audio.Permit(0);
                media.Permit(0);
            }
            if ((op is 6 or 7 or 9) && !allowWindowIdentity) throw new InvalidDataException();
            commands.WriteByte((byte)op);
            if (op is 5 or 7 or 8 or 9) {WriteNumber(commands,x); WriteNumber(commands,y);}
            var reply=Wait(()=>{
                if(replies.ReadByte()!=op) throw new InvalidDataException();
                uint[] roster=ReadRoster();
                byte[]? data=null;
                if(op is 2 or 5 or 8) {
                    int n=ReadNumber(replies);
                    if(n<45 || n>Frame.Bound(width,height)) throw new InvalidDataException();
                    data=new byte[n]; replies.ReadExactly(data);
                    Frame.Validate(data,width,height);
                }
                long window=op==6 ? ReadLong(replies) : 0;
                return (roster,data,window);
            });
            sandbox.Attest(reply.roster);
            if(op==6) {
                var identity=sandbox.VerifyRenderWindow(checked((nint)reply.window),width,height);
                WriteLong(output,reply.window);
                WriteNumber(output,checked((int)identity.Pid));
                WriteLong(output,checked((long)identity.Created));
                output.Flush();
                continue;
            }
            if(reply.data is not byte[] frame) continue;
            BinaryPrimitives.WriteUInt32LittleEndian(length,(uint)frame.Length);
            output.Write(length); output.Write(frame); output.Flush();
        }
        return 0;
    }
    internal static long ReadLong(Stream stream) {
        Span<byte> bytes=stackalloc byte[8];
        stream.ReadExactly(bytes);
        return BinaryPrimitives.ReadInt64LittleEndian(bytes);
    }
    internal static void WriteLong(Stream stream,long value) {
        Span<byte> bytes=stackalloc byte[8];
        BinaryPrimitives.WriteInt64LittleEndian(bytes,value);
        stream.Write(bytes);
    }
    internal static bool BoundedPointer(int x,int y) => x is >=0 and <=1023 && y is >=0 and <=1023;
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
    static (int Op,int X,int Y,long Deadline)? Command(Stream input)
    {
        Span<byte> buffer=stackalloc byte[32];
        for (int i=0;i<buffer.Length;i++) {
            int b=input.ReadByte();
            if (b<0 && i==0) return null;
            if (b==10) {
                string cmd=Encoding.ASCII.GetString(buffer[..i]);
                if (cmd=="frame") return (2,0,0,0);
                if (cmd=="window") return (6,0,0,0);
                if (cmd=="pause") return (3,0,0,0);
                if (cmd=="resume") return (4,0,0,0);
                if (cmd=="stop") return (0,0,0,0);
                var parts=cmd.Split(' ');
                if (parts is [("audio" or "media"),var until] &&
                    long.TryParse(until,NumberStyles.None,CultureInfo.InvariantCulture,out long deadline))
                    return (parts[0]=="media"?11:10,0,0,deadline);
                if (parts is [("frame" or "pointer" or "frameclick" or "pointerclick"),var sx,var sy] &&
                    int.TryParse(sx,NumberStyles.None,CultureInfo.InvariantCulture,out int x) &&
                    int.TryParse(sy,NumberStyles.None,CultureInfo.InvariantCulture,out int y) &&
                    BoundedPointer(x,y)) return (parts[0] switch {"frame"=>5,"pointer"=>7,"frameclick"=>8,_=>9},x,y,0);
                throw new InvalidDataException();
            }
            if (b is not (>= 'a' and <= 'z' or >= '0' and <= '9' or ' ')) throw new InvalidDataException();
            buffer[i]=(byte)b;
        }
        throw new InvalidDataException();
    }
}
