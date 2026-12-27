"""读取 data/seed.json 并完成数据库初始化、清空与重放。"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend import db as db_module
from backend.db import Database, now_iso

# 清空顺序：先子表再父表，保证外键约束下可安全删除
CLEAR_ORDER: Sequence[str] = (
    "audit_logs",
    "program_requirements",
    "textbooks",
    "evaluations",
    "announcements",
    "exams",
    "classrooms",
    "grades",
    "waitlist",
    "enrollments",
    "class_schedule",
    "classes",
    "courses",
    "students",
    "majors",
    "users",
    "colleges",
    "config",
    "seed_meta",
)

# 各表允许写入的列（白名单，避免种子文件携带未知字段）
TABLE_COLUMNS: Dict[str, Tuple[str, ...]] = {
    "colleges": ("college_id", "name"),
    "majors": ("major_id", "college_id", "name"),
    "users": (
        "user_id", "username", "password_hash", "role", "name",
        "college_id", "data_scope", "disabled",
    ),
    "students": (
        "student_id", "student_no", "name", "college_id", "major_id",
        "grade", "user_id", "status",
    ),
    "courses": ("course_id", "course_code", "course_name", "credit", "category", "college_id"),
    "classes": (
        "class_id", "course_id", "class_code", "term", "teacher_id",
        "capacity", "enrolled", "room", "max_credit",
    ),
    "class_schedule": ("class_id", "weekday", "period_start", "period_end", "room"),
    "enrollments": (
        "enroll_id", "student_id", "class_id", "state", "idempotency_key", "created_at",
    ),
    "waitlist": ("wait_id", "student_id", "class_id", "queued_at", "state"),
    "grades": (
        "grade_id", "student_id", "class_id", "usual_score", "final_score",
        "total_score", "state",
    ),
    "audit_logs": (
        "audit_id", "actor_id", "actor_name", "actor_role", "operated_at", "ip",
        "object_type", "object_id", "before_value", "after_value", "reason", "trace_id",
    ),
    "config": ("key", "value"),
    "classrooms": ("room_id", "name", "building", "capacity", "kind", "equipment"),
    "exams": (
        "exam_id", "class_id", "name", "exam_type", "exam_date", "start_time",
        "end_time", "room", "invigilator", "status",
    ),
    "announcements": (
        "announcement_id", "title", "content", "category", "publisher_id",
        "target_role", "pinned", "published_at",
    ),
    "evaluations": (
        "evaluation_id", "student_id", "class_id", "teaching_score", "content_score",
        "workload_score", "comment", "created_at",
    ),
    "textbooks": (
        "textbook_id", "course_id", "title", "isbn", "author", "publisher",
        "edition", "price", "stock",
    ),
    "program_requirements": (
        "requirement_id", "major_id", "course_id", "requirement_type", "min_credit",
    ),
}

# 插入顺序：先父表再子表
INSERT_ORDER: Sequence[str] = (
    "colleges",
    "majors",
    "users",
    "students",
    "courses",
    "classes",
    "class_schedule",
    "enrollments",
    "waitlist",
    "grades",
    "classrooms",
    "exams",
    "announcements",
    "evaluations",
    "textbooks",
    "program_requirements",
    "audit_logs",
    "config",
)

COUNT_TABLES: Sequence[str] = (
    "users",
    "colleges",
    "majors",
    "students",
    "courses",
    "classes",
    "class_schedule",
    "enrollments",
    "waitlist",
    "grades",
    "classrooms",
    "exams",
    "announcements",
    "evaluations",
    "textbooks",
    "program_requirements",
    "audit_logs",
    "sessions",
    "config",
)


def default_seed_path() -> Path:
    return db_module.ROOT_DIR / "data" / "seed.json"


def load_seed(seed_path: Optional[str] = None) -> Dict[str, Any]:
    path = Path(seed_path) if seed_path else default_seed_path()
    if not path.exists():
        raise FileNotFoundError(f"种子文件不存在: {path}")
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise ValueError("种子文件顶层必须是 JSON 对象")
    return data


def collect_counts(conn: sqlite3.Connection) -> Dict[str, int]:
    """统计各表行数；缺表时返回 0。"""
    counts: Dict[str, int] = {}
    for table in COUNT_TABLES:
        try:
            row = conn.execute(f"SELECT COUNT(*) AS c FROM {table}").fetchone()
            counts[table] = int(row[0]) if row is not None else 0
        except sqlite3.Error:
            counts[table] = 0
    return counts


def _insert_rows(conn: sqlite3.Connection, table: str, rows: Sequence[Dict[str, Any]]) -> int:
    columns = TABLE_COLUMNS[table]
    if not rows:
        return 0
    placeholders = ", ".join("?" for _ in columns)
    col_sql = ", ".join(columns)
    sql = f"INSERT INTO {table} ({col_sql}) VALUES ({placeholders})"
    inserted = 0
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError(f"种子 {table}[{index}] 不是对象")
        unknown = [k for k in row.keys() if k not in columns]
        if unknown:
            raise ValueError(f"种子 {table}[{index}] 含未知字段: {unknown}")
        values: List[Any] = []
        for col in columns:
            value = row.get(col)
            if value is not None and isinstance(value, (dict, list)):
                value = json.dumps(value, ensure_ascii=False)
            values.append(value)
        conn.execute(sql, values)
        inserted += 1
    return inserted


def _clear_all(conn: sqlite3.Connection, preserve_sessions: bool) -> None:
    for table in CLEAR_ORDER:
        conn.execute(f"DELETE FROM {table}")
    if not preserve_sessions:
        conn.execute("DELETE FROM sessions")
    # 重放自增序列，保证重复初始化后主键稳定
    try:
        conn.execute("DELETE FROM sqlite_sequence")
    except sqlite3.Error:
        pass


def clear_and_seed(
    db_path: str,
    seed_path: Optional[str] = None,
    preserve_sessions: bool = True,
) -> Dict[str, Any]:
    """清空业务表并重放种子数据，返回 seed_version/initialized_at/counts/last_log。"""
    seed_data = load_seed(seed_path)
    database = Database(db_path)
    with db_module.SEED_LOCK:
        database.init_schema()
        conn = database.connect()
        try:
            with db_module.transaction(conn):
                _clear_all(conn, preserve_sessions=preserve_sessions)
                for table in INSERT_ORDER:
                    rows = seed_data.get(table, []) or []
                    _insert_rows(conn, table, rows)

                seed_version = str(seed_data.get("seed_version", "v1"))
                initialized_at = now_iso()
                counts = collect_counts(conn)
                log_line = (
                    f"{initialized_at} 测试数据初始化完成: "
                    f"seed_version={seed_version}, users={counts.get('users', 0)}, "
                    f"courses={counts.get('courses', 0)}, classes={counts.get('classes', 0)}, "
                    f"enrollments={counts.get('enrollments', 0)}"
                )
                last_log = [log_line]
                conn.execute(
                    "INSERT INTO seed_meta (seed_version, initialized_at, last_log) VALUES (?, ?, ?)",
                    (seed_version, initialized_at, json.dumps(last_log, ensure_ascii=False)),
                )
        finally:
            conn.close()
    return {
        "seed_version": seed_version,
        "initialized_at": initialized_at,
        "counts": counts,
        "last_log": last_log,
    }


def ensure_seeded(database: Database) -> None:
    """服务启动时若库为空则自动装载种子。"""
    database.init_schema()
    conn = database.connect()
    try:
        row = conn.execute("SELECT COUNT(*) FROM users").fetchone()
        meta = conn.execute("SELECT COUNT(*) FROM seed_meta").fetchone()
        if row is None or meta is None or int(row[0]) == 0 or int(meta[0]) == 0:
            need_seed = True
        else:
            need_seed = False
    finally:
        conn.close()
    if need_seed:
        clear_and_seed(database.path, database.seed_path, preserve_sessions=True)


def read_seed_meta(conn: sqlite3.Connection) -> Dict[str, Any]:
    """读取 seed_meta 单行；缺表或缺记录时返回降级值。"""
    try:
        row = conn.execute(
            "SELECT seed_version, initialized_at, last_log FROM seed_meta ORDER BY rowid DESC LIMIT 1"
        ).fetchone()
    except sqlite3.Error:
        row = None
    if row is None:
        return {"seed_version": None, "initialized_at": None, "last_log": []}
    try:
        log_value = json.loads(row["last_log"]) if row["last_log"] else []
    except (TypeError, ValueError):
        log_value = []
    if not isinstance(log_value, list):
        log_value = [log_value]
    return {
        "seed_version": row["seed_version"],
        "initialized_at": row["initialized_at"],
        "last_log": log_value,
    }
