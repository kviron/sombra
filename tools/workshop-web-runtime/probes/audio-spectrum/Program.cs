using System.Buffers.Binary;

const int SampleRate = 48000, Length = 8192;
var spectrum = new AudioSpectrum();
var packet = new byte[AudioSpectrum.Bytes];
void Require(bool condition, string message) {
    if (!condition) throw new Exception(message);
}
float Tone(int frame, int hz, float level) => level * (float)Math.Sin(2 * Math.PI * hz * frame / SampleRate);
ushort[] Measure(long now) {
    spectrum.Write(packet, now);
    return Enumerable.Range(0, AudioSpectrum.Bins)
        .Select(index => BinaryPrimitives.ReadUInt16LittleEndian(packet.AsSpan(index * 2))).ToArray();
}
int Peak(ushort[] values) => Array.IndexOf(values, values.Max());

for (int i = 0; i < Length; i++) spectrum.Add(Tone(i, 100, .75f), Tone(i, 3000, .35f), SampleRate, 100);
var stereo = Measure(100);
Require(stereo.Length == 128 && packet.Length == 256, "The wire carries exactly 128 normalized stereo values.");
var left = stereo[..64]; var right = stereo[64..];
Require(Peak(left) < 30 && Peak(right) > 40, "Low and high tones are ordered in separate channels.");
Require(left.Max() > 35000 && right.Max() > 15000 && left.Max() > right.Max(), "Peaks track signal amplitude.");
Require(Measure(251).All(value => value == 0), "No recent samples yields silence.");

spectrum.Reset();
for (int i = 0; i < Length; i++) spectrum.Add(float.NaN, Tone(i, 1000, .7f), SampleRate, 500);
stereo = Measure(500);
Require(stereo[..64].All(value => value == 0) && stereo[64..].Max() > 30000, "Channels are isolated and non-finite samples are silent.");
spectrum.Reset();
Require(Measure(501).All(value => value == 0), "Lease release clears all cached samples.");
var wire = new byte[AudioPacket.FrameBytes];
var decoded = new float[AudioSpectrum.Bins];
BinaryPrimitives.WriteUInt16LittleEndian(wire.AsSpan(AudioPacket.HeaderBytes), 32768);
AudioPacket.Authorize(wire, 1000, 100);
Require(AudioPacket.Decode(wire, decoded, 200) && decoded[0] is > .49f and < .51f, "Current bins decode to normalized values.");
Require(!AudioPacket.Decode(wire, decoded, 221) && decoded.All(value => value == 0), "Old queued bins must decode as silence.");
AudioPacket.Authorize(wire, 240, 230);
Require(!AudioPacket.Decode(wire, decoded, 240), "Packets cannot outlive the owner lease.");
Console.WriteLine("PASS: fixed 128-bin stereo, low/high tones, amplitude, stale silence, channel isolation, reset and packet expiry.");
