import json
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from yandex_stream_helper import CHUNK, MAX_BYTES, Provider, server, track_metadata


class StreamTests(unittest.TestCase):
    @patch('yandex_stream_helper.subprocess.run')
    def test_large_mp3_final_range(self, run):
        provider = Provider.__new__(Provider)
        provider.url = lambda *_: 'https://example.test/track'
        body = b'x' * 49361
        headers = b'HTTP/2 206\r\nContent-Range: bytes 12320768-12370128/12370129\r\n\r\n'
        run.return_value = SimpleNamespace(returncode=0, stdout=headers + body)
        self.assertEqual(provider.chunk('1', 12320768), (body, 12370129))
        run.return_value.stdout = headers + body[:-1]
        with self.assertRaises(ValueError):
            provider.chunk('1', 12320768)


class ResolverTests(unittest.TestCase):
    def test_search_resolves_only_available_tracks(self):
        provider = Provider.__new__(Provider)
        def search(query, *, type_, timeout):
            self.assertEqual((query, type_, timeout), ('Animals', 'track', 8))
            return SimpleNamespace(tracks=SimpleNamespace(results=[
                SimpleNamespace(id=9, title='Animals', duration_ms=1234, available=True),
                SimpleNamespace(id=8, title='Animals', duration_ms=1234, available=True),
                SimpleNamespace(id=3, title='Animals', duration_ms=1234, available=False),
                SimpleNamespace(id=6, title='Animals', version='Live', duration_ms=1234, available=True),
            ]))
        provider.client = SimpleNamespace(search=search)
        self.assertEqual(provider.resolve({'search': 'Animals'}, 5),
                         [{'id': '9', 'title': 'Animals', 'durationMs': 1234},
                          {'id': '6', 'title': 'Animals (Live)', 'durationMs': 1234}])

    def test_track_metadata_accepts_yandex_artwork_and_optional_artist(self):
        track = SimpleNamespace(
            artists=[SimpleNamespace(name='First'), SimpleNamespace(name='Second')],
            cover_uri='avatars.yandex.net/get-music-content/42/%%',
        )
        self.assertEqual(track_metadata(track), {
            'artist': 'First, Second',
            'coverUrl': 'https://avatars.yandex.net/get-music-content/42/200x200',
        })
        track.cover_uri = 'music-avatars.music.yandex.net/get-music-content/42/%%'
        self.assertEqual(track_metadata(track)['coverUrl'], 'https://music-avatars.music.yandex.net/get-music-content/42/200x200')
        track.cover_uri = 'avatars.yandex.net.example.org/%%'
        self.assertNotIn('coverUrl', track_metadata(track))
        self.assertEqual(track_metadata(SimpleNamespace()), {})

    def test_playlist_order_and_duplicates_survive_metadata_lookup(self):
        provider = Provider.__new__(Provider)
        provider.client = SimpleNamespace(
            playlist=lambda *args, **kwargs: SimpleNamespace(tracks=[SimpleNamespace(id=i) for i in (9, 3, 9, 4)]),
            tracks=lambda ids, **kwargs: [SimpleNamespace(id=i, title=f'Track {i}', duration_ms=1234, available=True) for i in sorted(set(ids))],
        )
        rows = provider.resolve({'playlist': 'fixture'}, 3)
        self.assertEqual([row['id'] for row in rows], ['9', '3', '9'])

    def test_large_playlist_batches_lookups_and_keeps_order(self):
        provider = Provider.__new__(Provider)
        calls = []

        def tracks(ids, *, timeout):
            calls.append(ids)
            self.assertGreater(timeout, 0)
            self.assertLessEqual(timeout, 8)
            return [SimpleNamespace(id=i, title=f'Track {i}', duration_ms=1234, available=i != '5')
                    for i in reversed(ids) if i != '7']

        ids = [*range(1000, 2, -1), 'bad', 1000, 4321]
        provider.client = SimpleNamespace(
            users_playlists=lambda kind, **kwargs: SimpleNamespace(tracks=[SimpleNamespace(id=i) for i in ids]),
            tracks=tracks,
        )
        rows = provider.resolve({'owner': 'example', 'kind': '1'}, 1000)
        self.assertEqual([len(batch) for batch in calls], [100] * 9 + [98])
        self.assertEqual([row['id'] for row in rows], [str(i) for i in ids[:1000] if i not in (5, 7, 'bad')])

    def test_managed_token_is_request_scoped_and_checked(self):
        def provider(track):
            return SimpleNamespace(status=lambda: True, chunk=lambda *_: (track, 3))

        fallback = provider(b'old')
        calls = []
        def configure(token):
            calls.append(token)
            return provider(b'new' if token == 'managed-token' else b'rot')

        with server(fallback, 0, configure=configure) as app:
            thread = threading.Thread(target=app.serve_forever, daemon=True)
            thread.start()
            base = f'http://127.0.0.1:{app.server_port}'
            try:
                def load(path, token=None):
                    headers = {} if token is None else {'X-Sombra-Yandex-Token': token}
                    with urlopen(Request(base + path, headers=headers), timeout=3) as response:
                        return response.status, response.read()
                chunk = f'/chunk?id=1&offset=0&limit={CHUNK}'
                self.assertEqual(load('/status', 'managed-token'), (204, b''))
                self.assertEqual(load(chunk, 'managed-token'), (206, b'new'))
                self.assertEqual(load(chunk, 'rotated-token'), (206, b'rot'))
                self.assertEqual(load(chunk), (206, b'old'))
                self.assertEqual(calls, ['managed-token', 'rotated-token'])
                with self.assertRaises(HTTPError) as malformed:
                    load('/status', 'bad://token')
                self.assertEqual(malformed.exception.code, 400)
                malformed.exception.close()
            finally:
                app.shutdown()
                thread.join(timeout=3)

    def test_http_shape_and_bounds(self):
        def resolve(query, limit):
            self.assertEqual(query, {'owner': 'example', 'kind': '1'})
            return [{'id': '1', 'title': 'Fixture', 'durationMs': 1000}] * limit

        provider = SimpleNamespace(resolve=resolve, chunk=lambda track, offset: (b'123', offset + 3))
        with server(provider, 0) as app:
            thread = threading.Thread(target=app.serve_forever, daemon=True)
            thread.start()
            base = f'http://127.0.0.1:{app.server_port}'
            try:
                with urlopen(base + '/resolve?owner=example&kind=1&limit=2', timeout=3) as response:
                    self.assertEqual(len(json.load(response)['tracks']), 2)
                    self.assertEqual(response.headers['Cache-Control'], 'no-store')
                with urlopen(base + f'/chunk?id=1&offset=0&limit={CHUNK}', timeout=3) as response:
                    self.assertEqual(response.status, 206)
                    self.assertEqual(response.headers['Content-Range'], 'bytes 0-2/3')
                    self.assertEqual(response.read(), b'123')
                for offset in (10 * 1024 * 1024, 100 * 1024 * 1024, MAX_BYTES // CHUNK * CHUNK):
                    with urlopen(base + f'/chunk?id=1&offset={offset}&limit={CHUNK}', timeout=3) as response:
                        self.assertEqual(response.status, 206)
                        self.assertEqual(response.headers['Content-Range'], f'bytes {offset}-{offset+2}/{offset+3}')
                for offset in (1, MAX_BYTES + 1):
                    with self.assertRaises(HTTPError) as error:
                        urlopen(base + f'/chunk?id=1&offset={offset}&limit={CHUNK}', timeout=3)
                    self.assertEqual(error.exception.code, 416)
                    error.exception.close()
                with urlopen(base + '/resolve?owner=example&kind=1&limit=1000', timeout=3) as response:
                    self.assertEqual(len(json.load(response)['tracks']), 1000)
                for suffix in ('limit=1001', 'limit=0', 'limit=010', 'limit=1.5', 'limit=1&limit=2'):
                    with self.assertRaises(HTTPError) as error:
                        urlopen(base + '/resolve?owner=example&kind=1&' + suffix, timeout=3)
                    self.assertEqual(error.exception.code, 400)
                    error.exception.close()
            finally:
                app.shutdown()
                thread.join(timeout=3)


if __name__ == '__main__':
    unittest.main()
