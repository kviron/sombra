from contextlib import asynccontextmanager
import json
from uuid import uuid4

from aiohttp import web


TOOLS = {
    "room_chat_send": ("Отправить текст от имени Сомбры в чат текущей голосовой комнаты по явной просьбе участника.", "text"),
    "music_status": ("Узнать, что сейчас играет в комнате, стоит на паузе или пуст ли плеер.", None),
    "music_search": ("Найти треки Яндекс Музыки по названию и исполнителю.", "query"),
    "music_play": ("Запустить трек из результатов поиска сразу.", "trackId"),
    "music_add": ("Добавить трек из результатов поиска в очередь комнаты.", "trackId"),
    "music_pause": ("Поставить музыку комнаты на паузу.", None),
    "music_resume": ("Продолжить музыку комнаты после паузы.", None),
    "music_skip": ("Переключить музыку комнаты на следующий трек.", None),
    "music_stop": ("Остановить музыку комнаты и очистить очередь.", None),
}

ACTIONS = dict(zip(TOOLS, ("chat_send", "status", "search", "play_now", "add", "pause", "resume", "skip", "stop")))


class MusicTools:
    def __init__(self):
        self.execute = None

    async def request(self, request):
        if request.headers.get("Origin"):
            return web.Response(status=403)
        try:
            message = await request.json()
        except (ValueError, UnicodeError):
            return web.Response(status=400)
        if not isinstance(message, dict) or not isinstance(message.get("params", {}), dict):
            return web.Response(status=400)
        method, identifier = message.get("method"), message.get("id")
        if identifier is None:
            return web.Response(status=202)
        if method == "initialize":
            version = message.get("params", {}).get("protocolVersion")
            result = {"protocolVersion": version if version in ("2025-03-26", "2025-06-18", "2025-11-25")
                      else "2025-06-18", "capabilities": {"tools": {}},
                      "serverInfo": {"name": "sombra-music", "version": "1.0"}}
        elif method == "tools/list":
            result = {"tools": [
                {"name": name, "description": description, "annotations": {
                    "readOnlyHint": name in {"music_status", "music_search"}, "openWorldHint": False,
                    "destructiveHint": name in {"music_play", "music_skip", "music_stop"},
                }, "inputSchema": {
                    "type": "object", "properties": {arg: {"type": "string"}} if arg else {},
                    "required": [arg] if arg else [], "additionalProperties": False,
                }}
                for name, (description, arg) in TOOLS.items()
            ]}
        elif method == "tools/call":
            params = message.get("params", {})
            name, args = params.get("name"), params.get("arguments", {})
            tool = TOOLS.get(name) if isinstance(name, str) else None
            if (not self.execute or not tool or not isinstance(args, dict)
                    or set(args) != ({tool[1]} if tool[1] else set())
                    or any(not isinstance(value, str)
                           or not 1 <= len(value.strip()) <= (2000 if key == "text" else 160)
                           for key, value in args.items())):
                data = {"error": "invalid_tool_call"}
            else:
                data = await self.execute({"action": ACTIONS[name], **args})
            result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
                      "isError": "error" in data}
        elif method == "ping":
            result = {}
        else:
            return web.json_response({"jsonrpc": "2.0", "id": identifier,
                                      "error": {"code": -32601, "message": "Method not found"}})
        return web.json_response({"jsonrpc": "2.0", "id": identifier, "result": result})


@asynccontextmanager
async def music_mcp():
    tools = MusicTools()
    path = "/" + uuid4().hex
    app = web.Application(client_max_size=16_384)
    app.router.add_post(path, tools.request)
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=1, handler_cancellation=True)
    await runner.setup()
    try:
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        yield f"http://127.0.0.1:{runner.addresses[0][1]}{path}", tools
    finally:
        await runner.cleanup()
