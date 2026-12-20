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

double[] measured = new double[3];
int[] decibels = [-20, -35, -55];
for (int i = 0; i < decibels.Length; i++) {
    spectrum.Reset();
    float gain = (float)Math.Pow(10, decibels[i] / 20d);
    for (int n = 0; n < Length; n++) {
        float l = Tone(n, 137, .5f) + Tone(n, 443, .3f) + Tone(n, 1031, .2f);
        float r = Tone(n, 263, .5f) + Tone(n, 527, .3f) + Tone(n, 1811, .2f);
        spectrum.Add(gain * l, gain * r, SampleRate, 270);
    }
    var calibrated = Measure(270);
    measured[i] = calibrated.Max() / (double)ushort.MaxValue;
    Require(calibrated[..64].Max() > 0 && calibrated[64..].Max() > 0, "Both quiet channels are represented.");
    Require(Measure(421).All(value => value == 0), "A stale calibrated frame still clears to exact silence.");
}
Require(measured[0] is > .60 and < .65 && measured[1] is > .38 and < .43 && measured[2] is > .10 and < .15,
    "The visualizer calibration boosts ordinary and quiet synthesized input while preserving their order.");

spectrum.Reset();
for (int n = 0; n < Length; n++) {
    float l = 0, r = 0;
    for (int band = 0; band < 24; band++) {
        double f = 45 * Math.Pow(150, band / 23d);
        double phase = n * 2 * Math.PI * f / SampleRate + band * band;
        l += (float)(.025 * Math.Sin(phase));
        r += (float)(.02 * Math.Sin(phase * 1.1 + .3));
    }
    spectrum.Add(l, r, SampleRate, 430);
}
var broad = Measure(430);
Require(broad[..64].Count(value => value > 0) > 20 && broad[64..].Count(value => value > 0) > 20,
    "Broad synthetic stereo excites multiple bands in both channels.");

for (int n = 0; n < Length; n++) spectrum.Add(0, 0, SampleRate, 440);
Require(Measure(440).All(value => value == 0), "A full replacement window of silence has no automatic gain or residual bins.");
for (int n = 0; n < Length; n++) spectrum.Add(Tone(n, 443, .00001f), 0, SampleRate, 450);
Require(Measure(450).All(value => value == 0), "Below the calibrated floor is exactly zero.");
Console.WriteLine($"Calibrated stereo peaks: {string.Join(", ", measured.Select(value => value.ToString("F4")))}; broadband occupied: {broad.Count(value => value > 0)} / 128.");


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
