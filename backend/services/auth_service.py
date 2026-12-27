"""认证服务：登录、当前用户、登出。"""

from __future__ import annotations

import hashlib
from typing import Any, Dict, List

from backend import db as db_module
from backend import errors, middleware
from backend.db import Database

PASSWORD_SALT = "edu-salt:"

DEMO_ACCOUNTS: List[Dict[str, str]] = [
    {"username": "student_zhangsan", "password": "Demo@123", "role": "student", "name": "张三"},
    {"username": "teacher_lisi", "password": "Demo@123", "role": "teacher", "name": "李四"},
    {"username": "admin_wangwu", "password": "Demo@123", "role": "admin", "name": "王五"},
    {"username": "college_admin_math", "password": "Demo@123", "role": "college_admin", "name": "刘洋"},
    {"username": "leader_chen", "password": "Demo@123", "role": "leader", "name": "陈校长"},
    {"username": "sysadmin", "password": "Demo@123", "role": "sysadmin", "name": "赵管理"},
    {"username": "student_lina", "password": "Demo@123", "role": "student", "name": "李娜"},
    {"username": "teacher_wangfang", "password": "Demo@123", "role": "teacher", "name": "王芳"},
    {"username": "teacher_zhang", "password": "Demo@123", "role": "teacher", "name": "张伟"},
]


def hash_password(password: str) -> str:
    return hashlib.sha256((PASSWORD_SALT + password).encode("utf-8")).hexdigest()


def _validate_credentials(username: Any, password: Any) -> List[Dict[str, str]]:
    field_errors: List[Dict[str, str]] = []
    if not isinstance(username, str) or not username.strip():
        field_errors.append({"field": "username", "message": "用户名不能为空"})
    if not isinstance(password, str) or password == "":
        field_errors.append({"field": "password", "message": "密码不能为空"})
    return field_errors


def login(database: Database, username: Any, password: Any) -> Dict[str, Any]:
    """校验账号密码并签发 token。"""
    field_errors = _validate_credentials(username, password)
    if field_errors:
        raise errors.ApiError(
            "VALIDATION_ERROR",
            "用户名和密码不能为空",
            detail={"fields": field_errors},
        )

    conn = database.connect()
    try:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username.strip(),)).fetchone()
        if row is None:
            raise errors.ApiError("AUTH_USER_NOT_FOUND")
        if int(row["disabled"] or 0) == 1:
            raise errors.ApiError("AUTH_DISABLED")
        if hash_password(password) != row["password_hash"]:
            raise errors.ApiError("AUTH_BAD_PASSWORD")
        with db_module.transaction(conn):
            token = middleware.issue_session(conn, int(row["user_id"]))
        user = middleware.user_public(row)
    finally:
        conn.close()

    return {"token": token, "user": user}


def me(user: Dict[str, Any]) -> Dict[str, Any]:
    """返回当前登录用户信息（扁平结构）。"""
    return {
        "user_id": user.get("user_id"),
        "username": user.get("username"),
        "role": user.get("role"),
        "name": user.get("name"),
        "college_id": user.get("college_id"),
        "data_scope": user.get("data_scope"),
    }


def logout(database: Database, token: str) -> Dict[str, Any]:
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    finally:
        conn.close()
    return {"success": True, "message": "已退出登录"}


def demo_accounts() -> Dict[str, Any]:
    return {"password": "Demo@123", "accounts": DEMO_ACCOUNTS}
