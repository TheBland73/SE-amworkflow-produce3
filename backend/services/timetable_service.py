"""课表服务：个人课表汇总、冲突检测与 CSV 导出。

规则来源：冻结 spec.md 1.5 与 design.md 第 2 节。
学生按本人 ENROLLED 选课生成课表；教师按本人任教教学班生成课表。
"""

from __future__ import annotations

import csv
import io
from typing import Any, Dict, List, Optional

from backend import errors, middleware
from backend.db import Database

# 课程类别 -> 颜色键（前端按类别着色）
COLOR_BY_CATEGORY: Dict[str, str] = {
    "必修": "primary",
    "选修": "success",
    "实践": "warning",
    "通识": "info",
}
DEFAULT_COLOR_KEY = "secondary"


def _default_term(conn: Any, query: Dict[str, str]) -> Optional[str]:
    term = (query.get("term") or "").strip()
    if term:
        return term
    row = conn.execute("SELECT value FROM config WHERE key = 'default_term'").fetchone()
    if row is not None and row["value"]:
        return str(row["value"])
    return None


def _overlap_periods(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    return (
        a["weekday"] == b["weekday"]
        and a["period_start"] <= b["period_end"]
        and b["period_start"] <= a["period_end"]
    )


def my_timetable(database: Database, ctx: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    user = ctx.get("user") or {}
    role = user.get("role")
    is_staff = role not in (middleware.ROLE_STUDENT, middleware.ROLE_TEACHER)
    query = query or {}
    conn = database.connect()
    try:
        term = _default_term(conn, query)
        rows: List[Any] = []
        if role == middleware.ROLE_STUDENT:
            student = conn.execute(
                "SELECT student_id FROM students WHERE user_id = ?", (user.get("user_id"),)
            ).fetchone()
            if student is not None:
                rows = conn.execute(
                    """
                    SELECT cl.class_id, cl.course_id, cl.term,
                           cs.weekday, cs.period_start, cs.period_end,
                           COALESCE(NULLIF(cs.room, ''), cl.room) AS room,
                           c.course_code, c.course_name, c.category, c.credit,
                           u.name AS teacher_name
                    FROM enrollments e
                    JOIN classes cl ON cl.class_id = e.class_id
                    JOIN courses c ON c.course_id = cl.course_id
                    JOIN users u ON u.user_id = cl.teacher_id
                    JOIN class_schedule cs ON cs.class_id = cl.class_id
                    WHERE e.student_id = ? AND e.state = 'ENROLLED'
                      AND (? IS NULL OR cl.term = ?)
                    ORDER BY cs.weekday ASC, cs.period_start ASC, cs.period_end ASC, c.course_code ASC
                    """,
                    (int(student["student_id"]), term, term),
                ).fetchall()
        elif role == middleware.ROLE_TEACHER:
            rows = conn.execute(
                """
                SELECT cl.class_id, cl.course_id, cl.term,
                       cs.weekday, cs.period_start, cs.period_end,
                       COALESCE(NULLIF(cs.room, ''), cl.room) AS room,
                       c.course_code, c.course_name, c.category, c.credit,
                       u.name AS teacher_name
                FROM classes cl
                JOIN courses c ON c.course_id = cl.course_id
                JOIN users u ON u.user_id = cl.teacher_id
                JOIN class_schedule cs ON cs.class_id = cl.class_id
                WHERE cl.teacher_id = ?
                  AND (? IS NULL OR cl.term = ?)
                ORDER BY cs.weekday ASC, cs.period_start ASC, cs.period_end ASC, c.course_code ASC
                """,
                (int(user.get("user_id")), term, term),
            ).fetchall()
        elif is_staff:
            scope = " AND c.college_id = ?" if role == middleware.ROLE_COLLEGE_ADMIN else ""
            args = [term, term, user.get("college_id")] if scope else [term, term]
            rows = conn.execute(
                """
                SELECT cl.class_id, cl.course_id, cl.term, cl.teacher_id,
                       cs.weekday, cs.period_start, cs.period_end,
                       COALESCE(NULLIF(cs.room, ''), cl.room) AS room,
                       c.course_code, c.course_name, c.category, c.credit,
                       u.name AS teacher_name
                FROM classes cl
                JOIN courses c ON c.course_id = cl.course_id
                JOIN users u ON u.user_id = cl.teacher_id
                JOIN class_schedule cs ON cs.class_id = cl.class_id
                WHERE (? IS NULL OR cl.term = ?)""" + scope + """
                ORDER BY cs.weekday ASC, cs.period_start ASC, cs.period_end ASC, cl.class_code ASC
                """,
                tuple(args),
            ).fetchall()

        days: List[Dict[str, Any]] = []
        for row in rows:
            category = row["category"]
            days.append(
                {
                    "class_id": int(row["class_id"]),
                    "course_id": int(row["course_id"]),
                    "term": row["term"],
                    "weekday": int(row["weekday"]),
                    "period_start": int(row["period_start"]),
                    "period_end": int(row["period_end"]),
                    "course_code": row["course_code"],
                    "course_name": row["course_name"],
                    "category": category,
                    "credit": int(row["credit"]),
                    "teacher_name": row["teacher_name"],
                    "teacher_id": int(row["teacher_id"]) if "teacher_id" in row.keys() else None,
                    "room": row["room"],
                    "color_key": COLOR_BY_CATEGORY.get(category, DEFAULT_COLOR_KEY),
                    "conflict": False,
                }
            )

        # 冲突检测：不同教学班在同一星期存在节次重叠
        for i in range(len(days)):
            for j in range(i + 1, len(days)):
                left = days[i]
                right = days[j]
                if left["class_id"] == right["class_id"]:
                    continue
                if _overlap_periods(left, right):
                    shared_resource = (
                        (left["teacher_id"] is not None and left["teacher_id"] == right["teacher_id"])
                        or (bool(left["room"]) and left["room"] == right["room"])
                    )
                    if shared_resource or not is_staff:
                        left["conflict"] = True
                        right["conflict"] = True

        return {"term": term, "days": days, "total": len(days)}
    finally:
        conn.close()


def export_csv(database: Database, ctx: Dict[str, Any], query: Dict[str, str]) -> str:
    data = my_timetable(database, ctx, query)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["星期", "开始节次", "结束节次", "课程号", "课程名", "教师", "教室", "课程类别", "时间冲突"])
    for day in data["days"]:
        writer.writerow(
            [
                day["weekday"],
                day["period_start"],
                day["period_end"],
                day["course_code"],
                day["course_name"],
                day["teacher_name"],
                day["room"] or "",
                day["category"],
                "是" if day["conflict"] else "否",
            ]
        )
    return "\ufeff" + buffer.getvalue()
