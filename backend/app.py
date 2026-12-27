"""教务管理系统后端唯一入口。

用法：
  python backend/app.py --init --db data/edu.db
  python backend/app.py --reset --db data/edu.db
  python backend/app.py --host 127.0.0.1 --port 8000 --db data/edu.db
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import sys
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Type
from urllib.parse import parse_qs, unquote, urlsplit

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend import errors, seed  # noqa: E402
from backend.db import Database  # noqa: E402
from backend.router import JSON_CONTENT_TYPE, Request, Response, Router, create_router  # noqa: E402

WEB_DIR = ROOT_DIR / "web"


class EduRequestHandler(BaseHTTPRequestHandler):
    """将 HTTP 请求转换为 router.Request 并统一输出 JSON / 静态文件。"""

    protocol_version = "HTTP/1.1"
    server_version = "EduSystem/1.0"

    database: Database
    router: Router

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        # 保持服务输出安静，避免污染探针输出
        return

    def do_GET(self) -> None:  # noqa: N802
        self._handle("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._handle("POST")

    def do_PUT(self) -> None:  # noqa: N802
        self._handle("PUT")

    def do_PATCH(self) -> None:  # noqa: N802
        self._handle("PATCH")

    def do_DELETE(self) -> None:  # noqa: N802
        self._handle("DELETE")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.end_headers()

    # ---------- 内部实现 ----------

    def _handle(self, method: str) -> None:
        trace_id = uuid.uuid4().hex
        try:
            parsed = urlsplit(self.path)
            raw_path = unquote(parsed.path or "/")
            query = {
                key: values[-1]
                for key, values in parse_qs(parsed.query, keep_blank_values=True).items()
            }
            headers = {key: value for key, value in self.headers.items()}
            ip = self.client_address[0] if self.client_address else ""

            if method == "GET" and (raw_path == "/" or raw_path.startswith("/web/")):
                response = self._serve_static(raw_path, trace_id)
            else:
                body = self._read_body(trace_id)
                request = Request(
                    method=method,
                    path=raw_path,
                    query=query,
                    headers=headers,
                    body=body,
                    db=self.database,
                    trace_id=trace_id,
                    ip=ip,
                )
                response = self.router.dispatch(request)
        except errors.ApiError as exc:
            response = Response(
                status=exc.status,
                body=errors.error_body(exc.code, exc.message, exc.detail, trace_id),
            )
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            response = Response(
                status=500,
                body=errors.error_body("INTERNAL_ERROR", None, {}, trace_id),
            )
        self._write_response(response, trace_id)

    def _read_body(self, trace_id: str) -> Any:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            return {}
        try:
            length = int(length_header)
        except ValueError:
            raise errors.ApiError("VALIDATION_ERROR", "Content-Length 不合法")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise errors.ApiError("VALIDATION_ERROR", "请求体必须为 UTF-8 编码")
        if not text.strip():
            return {}
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise errors.ApiError(
                "VALIDATION_ERROR",
                "请求体不是合法 JSON",
                detail={"position": exc.pos, "trace_id": trace_id},
            )

    def _serve_static(self, raw_path: str, trace_id: str) -> Response:
        if raw_path in ("/", "/index.html"):
            relative = "index.html"
        else:
            relative = raw_path[len("/web/"):]
        target = (WEB_DIR / relative).resolve()
        try:
            target.relative_to(WEB_DIR.resolve())
        except ValueError:
            raise errors.ApiError("NOT_FOUND", "页面不存在")
        if not target.exists() or not target.is_file():
            raise errors.ApiError("NOT_FOUND", "页面不存在")
        content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in (
            "application/javascript",
            "application/json",
            "image/svg+xml",
        ):
            content_type = f"{content_type}; charset=utf-8"
        return Response(status=200, body=target.read_bytes(), content_type=content_type)

    def _write_response(self, response: Response, trace_id: str) -> None:
        body = response.body
        if body is None:
            payload = b""
            content_type = response.content_type
        elif isinstance(body, (dict, list)):
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            content_type = response.content_type or JSON_CONTENT_TYPE
        elif isinstance(body, str):
            payload = body.encode("utf-8")
            content_type = response.content_type or JSON_CONTENT_TYPE
        elif isinstance(body, (bytes, bytearray)):
            payload = bytes(body)
            content_type = response.content_type or "application/octet-stream"
        else:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            content_type = JSON_CONTENT_TYPE
        try:
            self.send_response(response.status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("X-Trace-Id", trace_id)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD" and payload:
                self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass


def make_handler(database: Database, router: Router) -> Type[EduRequestHandler]:
    class BoundHandler(EduRequestHandler):
        pass

    BoundHandler.database = database
    BoundHandler.router = router
    return BoundHandler


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="教务管理系统后端服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址")
    parser.add_argument("--port", type=int, default=8000, help="监听端口")
    parser.add_argument("--db", default="data/edu.db", help="SQLite 数据库文件路径")
    parser.add_argument("--init", action="store_true", help="初始化 schema 并装载测试数据")
    parser.add_argument("--reset", action="store_true", help="删除数据库后重新初始化并装载测试数据")
    return parser


def _remove_db_files(db_path: str) -> None:
    for suffix in ("", "-wal", "-shm", "-journal"):
        target = Path(db_path + suffix)
        if target.exists():
            target.unlink()


def main(argv: Optional[list] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    database = Database(args.db)

    if args.init or args.reset:
        if args.reset:
            _remove_db_files(database.path)
        database.init_schema()
        result = seed.clear_and_seed(database.path, database.seed_path, preserve_sessions=False)
        summary = {
            "status": "ok",
            "action": "reset" if args.reset else "init",
            "db": database.path,
            "seed_version": result["seed_version"],
            "initialized_at": result["initialized_at"],
            "counts": result["counts"],
        }
        print(json.dumps(summary, ensure_ascii=True))
        return 0

    seed.ensure_seeded(database)
    router = create_router()
    handler_cls = make_handler(database, router)
    server = ThreadingHTTPServer((args.host, args.port), handler_cls)
    server.daemon_threads = True
    print(
        f"Edu system backend listening on http://{args.host}:{args.port} (db={args.db})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
