"""SQLite 连接工厂、事务上下文、重试退避与失败注入钩子。"""

from __future__ import annotations

import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Sequence, TypeVar

from backend import errors

T = TypeVar("T")

BASE_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = BASE_DIR / "schema.sql"
ROOT_DIR = BASE_DIR.parent

# 与设计文档一致的北京时间偏移
TZ_CN = timezone(timedelta(hours=8))

# 死锁/写冲突重试退避（秒）：首次立即执行，随后 50ms、150ms、300ms
RETRY_DELAYS: Sequence[float] = (0.05, 0.15, 0.30)

SEED_LOCK = threading.RLock()


def now_iso() -> str:
    """返回 ISO-8601 时间字符串（+08:00）。"""
    return datetime.now(TZ_CN).isoformat(timespec="seconds")


def failure_injected(name: str) -> bool:
    """失败注入钩子：环境变量 EDU_FAIL_INJECT 命中名称时返回 True。

    供验收阶段注入审计写入失败等场景，不影响正常请求。
    """
    raw = os.environ.get("EDU_FAIL_INJECT", "")
    if not raw:
        return False
    targets = {item.strip() for item in raw.split(",") if item.strip()}
    return name in targets


class Database:
    """数据库访问入口；每个请求使用独立连接避免线程共享问题。"""

    def __init__(self, db_path: str) -> None:
        self.path = str(db_path)
        self.seed_path = str(ROOT_DIR / "data" / "seed.json")

    def connect(self) -> sqlite3.Connection:
        parent = Path(self.path).resolve().parent
        if parent and not parent.exists():
            parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=5.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 5000")
        return conn

    def init_schema(self) -> None:
        with SEED_LOCK:
            conn = self.connect()
            try:
                schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
                conn.executescript(schema_sql)
            finally:
                conn.close()


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """BEGIN IMMEDIATE 事务上下文，锁定冲突按退避重试。"""
    attempt = 0
    while True:
        try:
            conn.execute("BEGIN IMMEDIATE")
            break
        except sqlite3.OperationalError as exc:
            if "locked" in str(exc).lower() and attempt < len(RETRY_DELAYS):
                time.sleep(RETRY_DELAYS[attempt])
                attempt += 1
                continue
            if "locked" in str(exc).lower():
                raise errors.ApiError("CONCURRENCY_RETRY_EXHAUSTED")
            raise
    try:
        yield conn
        conn.execute("COMMIT")
    except errors.ApiError:
        _safe_rollback(conn)
        raise
    except sqlite3.OperationalError as exc:
        _safe_rollback(conn)
        if "locked" in str(exc).lower():
            raise errors.ApiError("CONCURRENCY_RETRY_EXHAUSTED")
        raise
    except Exception:
        _safe_rollback(conn)
        raise


def _safe_rollback(conn: sqlite3.Connection) -> None:
    try:
        conn.execute("ROLLBACK")
    except sqlite3.Error:
        pass


def run_with_retry(fn: Callable[[], T]) -> T:
    """执行可重试操作，锁定冲突时按退避重试。"""
    attempt = 0
    while True:
        try:
            return fn()
        except sqlite3.OperationalError as exc:
            if "locked" in str(exc).lower():
                if attempt < len(RETRY_DELAYS):
                    time.sleep(RETRY_DELAYS[attempt])
                    attempt += 1
                    continue
                raise errors.ApiError("CONCURRENCY_RETRY_EXHAUSTED")
            raise


def query_all(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> List[sqlite3.Row]:
    cur = conn.execute(sql, tuple(params))
    return cur.fetchall()


def query_one(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> Optional[sqlite3.Row]:
    cur = conn.execute(sql, tuple(params))
    return cur.fetchone()


def execute(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
    return conn.execute(sql, tuple(params))


def row_to_dict(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    return {key: row[key] for key in row.keys()}
