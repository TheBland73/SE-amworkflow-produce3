"""鉴权、RBAC 角色校验、限流与 trace_id 辅助。"""

from __future__ import annotations

import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional, Tuple

from backend import errors
from backend.db import TZ_CN, Database, now_iso

SESSION_TTL_HOURS = 24

# 角色常量
ROLE_STUDENT = "student"
ROLE_TEACHER = "teacher"
ROLE_ADMIN = "admin"  # 教务管理员
ROLE_COLLEGE_ADMIN = "college_admin"  # 院系管理员
ROLE_LEADER = "leader"  # 校领导（只读）
ROLE_SYSADMIN = "sysadmin"  # 系统管理员

ALL_ROLES = (
    ROLE_STUDENT,
    ROLE_TEACHER,
    ROLE_ADMIN,
    ROLE_COLLEGE_ADMIN,
    ROLE_LEADER,
    ROLE_SYSADMIN,
)

# 测试数据管理：冻结 TC-06 以教务管理员 admin_wangwu 调用 init/reset，
# 故同时允许教务管理员与系统管理员。
TESTDATA_ADMIN_ROLES = (ROLE_ADMIN, ROLE_SYSADMIN)
AUDIT_READ_ROLES = (ROLE_ADMIN, ROLE_SYSADMIN)


class RateLimiter:
    """进程内滑动窗口限流器（选课写接口等使用）。"""

    def __init__(self, limit: int = 60, window_seconds: float = 10.0) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._events: Dict[str, List[float]] = {}
        self._lock = threading.Lock()

    def check(self, key: str) -> Optional[int]:
        """返回 None 表示放行；否则返回建议重试等待秒数。"""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            events = [ts for ts in self._events.get(key, []) if ts > cutoff]
            if len(events) >= self.limit:
                wait = max(1, int(self.window_seconds - (now - events[0])) + 1)
                self._events[key] = events
                return wait
            events.append(now)
            self._events[key] = events
        return None

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


# 供后续选课接口复用的全局限流器
enroll_rate_limiter = RateLimiter(limit=120, window_seconds=10.0)


def get_header(headers: Dict[str, str], name: str) -> Optional[str]:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target:
            return value
    return None


def extract_bearer_token(headers: Dict[str, str]) -> Optional[str]:
    raw = get_header(headers, "Authorization")
    if not raw:
        return None
    parts = raw.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def user_public(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "user_id": row["user_id"],
        "username": row["username"],
        "role": row["role"],
        "name": row["name"],
        "college_id": row["college_id"],
        "data_scope": row["data_scope"],
    }


def issue_session(conn: sqlite3.Connection, user_id: int) -> str:
    token = str(uuid.uuid4())
    created_at = now_iso()
    expires_at = (datetime.now(TZ_CN) + timedelta(hours=SESSION_TTL_HOURS)).isoformat(timespec="seconds")
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token, user_id, created_at, expires_at),
    )
    return token


def authenticate(database: Database, headers: Dict[str, str]) -> Tuple[Dict[str, Any], str]:
    """校验 Bearer token 并返回 (user_dict, token)；失败抛 AUTH_TOKEN_INVALID。"""
    token = extract_bearer_token(headers)
    if not token:
        raise errors.ApiError("AUTH_TOKEN_INVALID")
    conn = database.connect()
    try:
        row = conn.execute(
            """
            SELECT s.token, s.expires_at AS session_expires_at,
                   u.user_id, u.username, u.role, u.name, u.college_id, u.data_scope, u.disabled
            FROM sessions s
            JOIN users u ON u.user_id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        raise errors.ApiError("AUTH_TOKEN_INVALID")
    if row["disabled"]:
        raise errors.ApiError("AUTH_DISABLED")
    expires_at = row["session_expires_at"]
    if expires_at:
        try:
            expires = datetime.fromisoformat(expires_at)
        except ValueError:
            expires = None
        if expires is not None and expires <= datetime.now(TZ_CN):
            conn2 = database.connect()
            try:
                conn2.execute("DELETE FROM sessions WHERE token = ?", (token,))
            finally:
                conn2.close()
            raise errors.ApiError("AUTH_TOKEN_INVALID")
    return user_public(row), token


def require_roles(user: Dict[str, Any], allowed: Optional[Iterable[str]], message: Optional[str] = None) -> None:
    """功能权限校验：allowed 为 None 表示任意已登录角色均可访问。"""
    if allowed is None:
        return
    if user.get("role") not in set(allowed):
        raise errors.ApiError("FORBIDDEN", message or "您无权执行该操作", detail={"required_roles": list(allowed)})


def require_data_scope(
    user: Dict[str, Any],
    *,
    college_id: Optional[int] = None,
    owner_id: Optional[int] = None,
    write: bool = False,
) -> None:
    """数据范围校验：all / readonly / college / self。

    - admin、sysadmin：全校范围（all）。
    - leader：全校只读；写操作一律 FORBIDDEN。
    - college_admin：仅本院系（college），跨院系返回可读中文提示。
    - teacher：仅本人教学班（本人数据范围）。
    - student：仅本人（self），写操作一律 FORBIDDEN。
    """
    role = user.get("role")
    if role in (ROLE_ADMIN, ROLE_SYSADMIN):
        return
    if role == ROLE_LEADER:
        if write:
            raise errors.ApiError("FORBIDDEN", "校领导账号为全校只读，不能执行写操作")
        return
    if role == ROLE_COLLEGE_ADMIN:
        if college_id is None or user.get("college_id") != college_id:
            message = (
                "您无权修改其他学院的教学班成绩"
                if write
                else "您无权查看其他学院的教学班成绩"
            )
            raise errors.ApiError(
                "FORBIDDEN",
                message,
                detail={"required_college_id": college_id, "user_college_id": user.get("college_id")},
            )
        return
    if role == ROLE_TEACHER:
        if owner_id is None or user.get("user_id") != owner_id:
            message = (
                "您无权修改其他教师教学班的成绩"
                if write
                else "您无权查看其他教师教学班的成绩"
            )
            raise errors.ApiError(
                "FORBIDDEN",
                message,
                detail={"teacher_id": owner_id, "user_id": user.get("user_id")},
            )
        return
    if role == ROLE_STUDENT:
        if write:
            raise errors.ApiError("FORBIDDEN", "学生无权修改教学班成绩")
        return
    raise errors.ApiError("FORBIDDEN", "您无权执行该操作")
