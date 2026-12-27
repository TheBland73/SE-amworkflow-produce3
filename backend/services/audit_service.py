"""审计服务：审计写入（失败即抛错触发事务回滚）与审计查询。

审计记录字段固定为：
actor_id, actor_name, actor_role, operated_at, ip, object_type, object_id,
before_value, after_value, reason, trace_id。
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Dict, List, Optional, Sequence

from backend import db as db_module
from backend import errors
from backend.db import Database, now_iso

MAX_LIMIT = 200
DEFAULT_LIMIT = 100

# 失败注入环境变量命中以下任一名称时，模拟审计写入失败
FAILURE_INJECT_NAMES: Sequence[str] = ("audit_write", "audit", "AUDIT_WRITE_FAILED")


def _failure_injected() -> bool:
    for name in FAILURE_INJECT_NAMES:
        if db_module.failure_injected(name):
            return True
    return False


def _dump_value(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        # 仍按 JSON 字符串保存，读取时统一还原
        return json.dumps(value, ensure_ascii=False)
    return json.dumps(value, ensure_ascii=False, default=str)


def _load_value(raw: Any) -> Any:
    if raw is None:
        return None
    if isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return raw


def write_audit(
    conn: sqlite3.Connection,
    *,
    actor: Optional[Dict[str, Any]],
    ip: str = "",
    trace_id: str = "",
    object_type: str,
    object_id: int,
    before_value: Any = None,
    after_value: Any = None,
    reason: str = "",
) -> int:
    """在当前事务连接上写入一条审计记录。

    任何失败（含失败注入）都会抛出 AUDIT_WRITE_FAILED，由外层事务整体回滚。
    """
    if _failure_injected():
        raise errors.ApiError("AUDIT_WRITE_FAILED", detail={"injected": True})

    actor = actor or {}
    actor_id = actor.get("user_id")
    try:
        actor_id_int = int(actor_id) if actor_id is not None else 0
    except (TypeError, ValueError):
        actor_id_int = 0
    actor_name = str(actor.get("name") or actor.get("username") or "")
    actor_role = str(actor.get("role") or "")

    try:
        cursor = conn.execute(
            """
            INSERT INTO audit_logs (
                actor_id, actor_name, actor_role, operated_at, ip,
                object_type, object_id, before_value, after_value, reason, trace_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                actor_id_int,
                actor_name,
                actor_role,
                now_iso(),
                ip or "",
                str(object_type),
                int(object_id),
                _dump_value(before_value),
                _dump_value(after_value),
                reason or "",
                trace_id or "",
            ),
        )
        return int(cursor.lastrowid)
    except sqlite3.Error as exc:
        raise errors.ApiError("AUDIT_WRITE_FAILED", detail={"db_error": str(exc)})


def _row_to_record(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "actor_id": row["actor_id"],
        "actor_name": row["actor_name"],
        "actor_role": row["actor_role"],
        "operated_at": row["operated_at"],
        "ip": row["ip"],
        "object_type": row["object_type"],
        "object_id": row["object_id"],
        "before_value": _load_value(row["before_value"]),
        "after_value": _load_value(row["after_value"]),
        "reason": row["reason"],
        "trace_id": row["trace_id"],
    }


def query(database: Database, params: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """按 object_type / object_id / limit 查询审计日志。"""
    params = params or {}
    object_type = (params.get("object_type") or "").strip() or None

    object_id: Optional[int] = None
    raw_object_id = params.get("object_id")
    if raw_object_id not in (None, ""):
        try:
            object_id = int(str(raw_object_id).strip())
        except (TypeError, ValueError):
            raise errors.ApiError(
                "VALIDATION_ERROR",
                "object_id 必须为整数",
                detail={"fields": [{"field": "object_id", "message": "必须为整数"}]},
            )

    raw_limit = params.get("limit")
    requested_limit = DEFAULT_LIMIT
    if raw_limit not in (None, ""):
        try:
            requested_limit = int(str(raw_limit).strip())
        except (TypeError, ValueError):
            raise errors.ApiError(
                "VALIDATION_ERROR",
                "limit 必须为正整数",
                detail={"fields": [{"field": "limit", "message": "必须为正整数"}]},
            )
        if requested_limit <= 0:
            raise errors.ApiError(
                "VALIDATION_ERROR",
                "limit 必须为正整数",
                detail={"fields": [{"field": "limit", "message": "必须为正整数"}]},
            )

    truncated = requested_limit > MAX_LIMIT
    limit = min(requested_limit, MAX_LIMIT)

    clauses: List[str] = []
    args: List[Any] = []
    if object_type is not None:
        clauses.append("object_type = ?")
        args.append(object_type)
    if object_id is not None:
        clauses.append("object_id = ?")
        args.append(object_id)
    where_sql = (" WHERE " + " AND ".join(clauses)) if clauses else ""

    conn = database.connect()
    try:
        total_row = conn.execute("SELECT COUNT(*) AS c FROM audit_logs" + where_sql, tuple(args)).fetchone()
        total = int(total_row["c"]) if total_row is not None else 0
        rows = conn.execute(
            """
            SELECT actor_id, actor_name, actor_role, operated_at, ip,
                   object_type, object_id, before_value, after_value, reason, trace_id
            FROM audit_logs
            """
            + where_sql
            + " ORDER BY audit_id DESC LIMIT ?",
            tuple(args) + (limit,),
        ).fetchall()
    finally:
        conn.close()

    return {
        "items": [_row_to_record(row) for row in rows],
        "total": total,
        "truncated": truncated,
    }
