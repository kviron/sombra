"""Loopback-only, seekable WAV fixture for the local Sombra room-music MVP."""
import argparse
import io
import math
import re
import struct
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def tone(frequency):
    with io.BytesIO() as output:
        with wave.open(output, "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            wav.writeframes(b"".join(
                struct.pack("<h", int(1400 * math.sin(2 * math.pi * frequency * i / 8000)))
                for i in range(8000 * 30)
            ))
        return output.getvalue()


AUDIO = {"/test.wav": tone(440), "/second.wav": tone(660)}


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        self._audio(body=True)

    def do_HEAD(self):
        self._audio(body=False)

    def _audio(self, *, body):
        audio = AUDIO.get(self.path)
        if audio is None:
            self.send_error(404)
            return
        size = len(audio)
        start, end = 0, size - 1
        requested = self.headers.get("Range")
        if requested is not None:
            parsed = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", requested)
            if parsed and parsed[1]:
                start = int(parsed[1])
                if parsed[2]:
                    end = min(end, int(parsed[2]))
            elif parsed and parsed[2] and int(parsed[2]) > 0:
                start = max(0, size - int(parsed[2]))
            else:
                start = size
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        self.send_response(206 if requested is not None else 200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if requested is not None:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if body:
            self.wfile.write(audio[start:end + 1])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    with ThreadingHTTPServer(("127.0.0.1", parser.parse_args().port), Fixture) as httpd:
        print(f"Local 30-second WAV: http://127.0.0.1:{httpd.server_port}/test.wav", flush=True)
        httpd.serve_forever()
