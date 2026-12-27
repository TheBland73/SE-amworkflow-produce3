"""选课服务：课程列表、选课、退课、候补、候补转正与防超卖。

规则来源：冻结 spec.md 1.4、2.1 与 design.md 第 2/3 节。
所有写操作在 BEGIN IMMEDIATE 事务内完成，选课/退课与审计同事务。
"""

from __future__ import annotations

import logging
import sqlite3
import uuid
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend import db as db_module
from backend import errors, middleware
from backend.db import Database, now_iso
from backend.services import audit_service

LOGGER = logging.getLogger("edu.enroll")


# ---------------------------------------------------------------------------
# 通用辅助
# ---------------------------------------------------------------------------


def _require_int(value: Any, field: str) -> int:
    if isinstance(value, bool):
        raise errors.ApiError(
            "VALIDATION_ERROR",
            f"字段 {field} 必须为整数",
            detail={"fields": [{"field": field, "message": "必须为整数"}]},
        )
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            pass
    raise errors.ApiError(
        "VALIDATION_ERROR",
        f"字段 {field} 必须为整数",
        detail={"fields": [{"field": field, "message": "必须为整数"}]},
    )


def _resolve_student(conn: sqlite3.Connection, user: Dict[str, Any]) -> sqlite3.Row:
    role = (user or {}).get("role")
    if role != middleware.ROLE_STUDENT:
        raise errors.ApiError(
            "FORBIDDEN",
            "仅学生可执行选课、退课与候补操作",
            detail={"required_roles": [middleware.ROLE_STUDENT]},
        )
    user_id = (user or {}).get("user_id")
    row = conn.execute(
        "SELECT student_id, student_no, name, college_id FROM students WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    if row is None:
        raise errors.ApiError("FORBIDDEN", "当前账号未关联学生学籍信息")
    return row


def _config_value(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM config WHERE key = ?", (key,)).fetchone()
    if row is None or row["value"] is None:
        return default
    return str(row["value"])


def _schedule_map(conn: sqlite3.Connection, class_ids: Sequence[int]) -> Dict[int, List[Dict[str, Any]]]:
    if not class_ids:
        return {}
    placeholders = ",".join("?" for _ in class_ids)
    rows = conn.execute(
        f"""
        SELECT class_id, weekday, period_start, period_end, room
        FROM class_schedule
        WHERE class_id IN ({placeholders})
        ORDER BY weekday ASC, period_start ASC, period_end ASC
        """,
        tuple(class_ids),
    ).fetchall()
    out: Dict[int, List[Dict[str, Any]]] = {}
    for row in rows:
        out.setdefault(int(row["class_id"]), []).append(
            {
                "weekday": int(row["weekday"]),
                "period_start": int(row["period_start"]),
                "period_end": int(row["period_end"]),
                "room": row["room"],
            }
        )
    return out


def _overlap(a: Any, b: Any) -> bool:
    return (
        int(a["weekday"]) == int(b["weekday"])
        and int(a["period_start"]) <= int(b["period_end"])
        and int(b["period_start"]) <= int(a["period_end"])
    )


def _schedules_conflict(left: Sequence[Any], right: Sequence[Any]) -> bool:
    for item in left:
        for other in right:
            if _overlap(item, other):
                return True
    return False


def _enrolled_credit(conn: sqlite3.Connection, student_id: int, term: Optional[str]) -> int:
    row = conn.execute(
        """
        SELECT COALESCE(SUM(c.credit), 0) AS total
        FROM enrollments e
        JOIN classes cl ON cl.class_id = e.class_id
        JOIN courses c ON c.course_id = cl.course_id
        WHERE e.student_id = ? AND e.state = 'ENROLLED' AND (? IS NULL OR cl.term = ?)
        """,
        (student_id, term, term),
    ).fetchone()
    return int(row["total"]) if row is not None else 0


def _find_conflicts(
    conn: sqlite3.Connection, student_id: int, class_id: int, term: Optional[str]
) -> List[Dict[str, Any]]:
    """候选教学班与学生在读选课时段逐节比对，返回冲突列表。"""
    candidate = conn.execute(
        "SELECT weekday, period_start, period_end, room FROM class_schedule WHERE class_id = ?",
        (class_id,),
    ).fetchall()
    if not candidate:
        return []
    rows = conn.execute(
        """
        SELECT cl.class_id, c.course_code, c.course_name,
               cs.weekday, cs.period_start, cs.period_end, cs.room
        FROM enrollments e
        JOIN classes cl ON cl.class_id = e.class_id
        JOIN courses c ON c.course_id = cl.course_id
        JOIN class_schedule cs ON cs.class_id = cl.class_id
        WHERE e.student_id = ? AND e.state = 'ENROLLED' AND e.class_id != ?
          AND (? IS NULL OR cl.term = ?)
        ORDER BY cs.weekday ASC, cs.period_start ASC
        """,
        (student_id, class_id, term, term),
    ).fetchall()
    conflicts: List[Dict[str, Any]] = []
    seen = set()
    for row in rows:
        for cand in candidate:
            if not _overlap(row, cand):
                continue
            key = (int(row["class_id"]), int(row["weekday"]), int(row["period_start"]), int(row["period_end"]))
            if key in seen:
                continue
            seen.add(key)
            conflicts.append(
                {
                    "class_id": int(row["class_id"]),
                    "course_code": row["course_code"],
                    "course_name": row["course_name"],
                    "weekday": int(row["weekday"]),
                    "period_start": int(row["period_start"]),
                    "period_end": int(row["period_end"]),
                    "room": row["room"],
                }
            )
    return conflicts


def _join_waitlist_tx(conn: sqlite3.Connection, student_id: int, class_id: int) -> Dict[str, Any]:
    existing = conn.execute(
        "SELECT wait_id, state, queued_at FROM waitlist WHERE student_id = ? AND class_id = ?",
        (student_id, class_id),
    ).fetchone()
    now = now_iso()
    if existing is not None:
        wait_id = int(existing["wait_id"])
        if existing["state"] == "WAITING":
            return {"wait_id": wait_id, "state": "WAITING", "queued_at": existing["queued_at"]}
        conn.execute(
            "UPDATE waitlist SET state = 'WAITING', queued_at = ? WHERE wait_id = ?",
            (now, wait_id),
        )
        return {"wait_id": wait_id, "state": "WAITING", "queued_at": now}
    cursor = conn.execute(
        "INSERT INTO waitlist (student_id, class_id, queued_at, state) VALUES (?, ?, ?, 'WAITING')",
        (student_id, class_id, now),
    )
    return {"wait_id": int(cursor.lastrowid), "state": "WAITING", "queued_at": now}


def _log_promotion_failure(wait_id: int, class_id: int, reason: str) -> None:
    LOGGER.warning("候补转正失败，保持候补状态: wait_id=%s class_id=%s reason=%s", wait_id, class_id, reason)


# ---------------------------------------------------------------------------
# 课程列表
# ---------------------------------------------------------------------------


def list_courses(database: Database, ctx: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    user = ctx.get("user") or {}
    query = query or {}
    conn = database.connect()
    try:
        term = (query.get("term") or "").strip() or None
        if term is None:
            term = _config_value(conn, "default_term", "") or None

        sql = """
            SELECT cl.class_id, cl.class_code, cl.course_id, cl.term, cl.teacher_id,
                   cl.capacity, cl.enrolled, cl.room AS class_room, cl.max_credit,
                   c.course_code, c.course_name, c.credit, c.category,
                   c.college_id AS course_college_id,
                   u.name AS teacher_name
            FROM classes cl
            JOIN courses c ON c.course_id = cl.course_id
            JOIN users u ON u.user_id = cl.teacher_id
            WHERE 1 = 1
        """
        args: List[Any] = []
        if term:
            sql += " AND cl.term = ?"
            args.append(term)

        name = (query.get("name") or "").strip()
        if name:
            sql += " AND c.course_name LIKE ?"
            args.append(f"%{name}%")
        code = (query.get("code") or "").strip()
        if code:
            sql += " AND c.course_code LIKE ?"
            args.append(f"%{code}%")

        raw_college = query.get("college_id")
        if raw_college not in (None, ""):
            college_id = _require_int(raw_college, "college_id")
            sql += " AND c.college_id = ?"
            args.append(college_id)
        raw_teacher = query.get("teacher_id")
        if raw_teacher not in (None, ""):
            teacher_id = _require_int(raw_teacher, "teacher_id")
            sql += " AND cl.teacher_id = ?"
            args.append(teacher_id)
        raw_credit = query.get("credit")
        if raw_credit not in (None, ""):
            credit = _require_int(raw_credit, "credit")
            sql += " AND c.credit = ?"
            args.append(credit)

        sql += " ORDER BY cl.class_id ASC"
        rows = conn.execute(sql, tuple(args)).fetchall()
        class_ids = [int(row["class_id"]) for row in rows]
        schedules = _schedule_map(conn, class_ids)

        student_id: Optional[int] = None
        enrolled_class_ids = set()
        enrolled_course_ids = set()
        enrolled_schedules: List[List[Dict[str, Any]]] = []
        waitlist_class_ids = set()

        if user.get("role") == middleware.ROLE_STUDENT:
            srow = conn.execute(
                "SELECT student_id FROM students WHERE user_id = ?", (user.get("user_id"),)
            ).fetchone()
            if srow is not None:
                student_id = int(srow["student_id"])
                enrolled_rows = conn.execute(
                    """
                    SELECT e.class_id, cl.course_id
                    FROM enrollments e
                    JOIN classes cl ON cl.class_id = e.class_id
                    WHERE e.student_id = ? AND e.state = 'ENROLLED'
                    """,
                    (student_id,),
                ).fetchall()
                enrolled_class_ids = {int(r["class_id"]) for r in enrolled_rows}
                enrolled_course_ids = {int(r["course_id"]) for r in enrolled_rows}
                enrolled_schedules_map = _schedule_map(conn, sorted(enrolled_class_ids))
                enrolled_schedules = [
                    entries for cid, entries in enrolled_schedules_map.items() if cid in enrolled_class_ids
                ]
                wait_rows = conn.execute(
                    "SELECT class_id FROM waitlist WHERE student_id = ? AND state = 'WAITING'",
                    (student_id,),
                ).fetchall()
                waitlist_class_ids = {int(r["class_id"]) for r in wait_rows}

        items: List[Dict[str, Any]] = []
        for row in rows:
            class_id = int(row["class_id"])
            schedule = [
                {
                    "weekday": entry["weekday"],
                    "period_start": entry["period_start"],
                    "period_end": entry["period_end"],
                    "room": entry["room"] or row["class_room"],
                }
                for entry in schedules.get(class_id, [])
            ]
            if student_id is None:
                status = "forbidden"
            elif class_id in enrolled_class_ids:
                status = "enrolled"
            elif class_id in waitlist_class_ids:
                status = "waitlist"
            elif int(row["enrolled"]) >= int(row["capacity"]):
                status = "full"
            elif int(row["course_id"]) in enrolled_course_ids:
                status = "duplicate"
            elif any(_schedules_conflict(schedule, other) for other in enrolled_schedules):
                status = "time_conflict"
            else:
                status = "available"
            items.append(
                {
                    "class_id": class_id,
                    "class_code": row["class_code"],
                    "course_id": int(row["course_id"]),
                    "course_code": row["course_code"],
                    "course_name": row["course_name"],
                    "credit": int(row["credit"]),
                    "category": row["category"],
                    "college_id": int(row["course_college_id"]),
                    "teacher_id": int(row["teacher_id"]),
                    "teacher_name": row["teacher_name"],
                    "term": row["term"],
                    "capacity": int(row["capacity"]),
                    "enrolled": int(row["enrolled"]),
                    "room": row["class_room"],
                    "max_credit": int(row["max_credit"]),
                    "schedule": schedule,
                    "status": status,
                }
            )
        return {"items": items, "total": len(items), "term": term}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 选课
# ---------------------------------------------------------------------------


def _extract_idempotency_key(
    headers: Dict[str, str], payload: Dict[str, Any]
) -> str:
    raw = middleware.get_header(headers or {}, "Idempotency-Key")
    if raw is None:
        raw = payload.get("idempotency_key")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return str(uuid.uuid4())


def _enroll_response(
    conn: sqlite3.Connection,
    student_id: int,
    enrollment_row: sqlite3.Row,
    term: Optional[str],
    idem_key: str,
    replay: bool,
) -> Dict[str, Any]:
    return {
        "enroll_id": int(enrollment_row["enroll_id"]),
        "state": enrollment_row["state"],
        "class_id": int(enrollment_row["class_id"]),
        "credit_total": _enrolled_credit(conn, student_id, term),
        "idempotency_key": idem_key,
        "idempotent_replay": replay,
    }


def enroll(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    force_waitlist = bool(body.get("force_waitlist", False))
    idem_key = _extract_idempotency_key(ctx.get("headers") or {}, body)
    raw_reason = body.get("reason")
    reason = raw_reason.strip() if isinstance(raw_reason, str) and raw_reason.strip() else "学生选课"

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            student = _resolve_student(conn, user)
            student_id = int(student["student_id"])

            cls = conn.execute(
                """
                SELECT cl.class_id, cl.course_id, cl.term, cl.teacher_id,
                       cl.capacity, cl.enrolled, cl.room, cl.max_credit,
                       c.course_code, c.course_name, c.credit
                FROM classes cl
                JOIN courses c ON c.course_id = cl.course_id
                WHERE cl.class_id = ?
                """,
                (class_id,),
            ).fetchone()
            if cls is None:
                raise errors.ApiError("CLASS_NOT_FOUND", detail={"class_id": class_id})

            # 1) 幂等键重放：返回原结果，不再扣减容量
            existing_key = conn.execute(
                "SELECT enroll_id, student_id, class_id, state FROM enrollments WHERE idempotency_key = ?",
                (idem_key,),
            ).fetchone()
            if existing_key is not None:
                if int(existing_key["student_id"]) != student_id or int(existing_key["class_id"]) != class_id:
                    raise errors.ApiError(
                        "VALIDATION_ERROR",
                        "幂等键已被其他选课请求占用",
                        detail={"idempotency_key": idem_key},
                    )
                return _enroll_response(conn, student_id, existing_key, cls["term"], idem_key, replay=True)

            # 2) 同一学生同一教学班仅可存在一条有效选课记录
            existing = conn.execute(
                "SELECT enroll_id, student_id, class_id, state FROM enrollments WHERE student_id = ? AND class_id = ?",
                (student_id, class_id),
            ).fetchone()
            if existing is not None and existing["state"] == "ENROLLED":
                raise errors.ApiError(
                    "ALREADY_ENROLLED",
                    detail={
                        "class_id": class_id,
                        "enroll_id": int(existing["enroll_id"]),
                        "state": "DUPLICATE",
                    },
                )

            # 2.1) 同一学期同一课程只能修读一个教学班。前端的 duplicate
            # 标记只是提示，接口层也必须校验，避免换班时重复占用学分。
            duplicate = conn.execute(
                """
                SELECT e.class_id, cl.class_code, c.course_name
                FROM enrollments e
                JOIN classes cl ON cl.class_id = e.class_id
                JOIN courses c ON c.course_id = cl.course_id
                WHERE e.student_id = ? AND e.state = 'ENROLLED'
                  AND cl.course_id = ? AND cl.term = ? AND e.class_id != ?
                ORDER BY e.enroll_id ASC LIMIT 1
                """,
                (student_id, cls["course_id"], cls["term"], class_id),
            ).fetchone()
            if duplicate is not None:
                raise errors.ApiError(
                    "ALREADY_ENROLLED",
                    f"已选修该课程的其他教学班：{duplicate['class_code']}，请先退选原班",
                    detail={
                        "class_id": class_id,
                        "existing_class_id": int(duplicate["class_id"]),
                        "existing_class_code": duplicate["class_code"],
                        "state": "DUPLICATE",
                    },
                )

            # 3) 时间冲突判定
            conflicts = _find_conflicts(conn, student_id, class_id, cls["term"])
            if conflicts:
                names = "、".join(dict.fromkeys(c["course_name"] for c in conflicts))
                raise errors.ApiError(
                    "TIME_CONFLICT",
                    f"上课时间与已选课程冲突：{names}",
                    detail={"class_id": class_id, "conflicts": conflicts},
                )

            # 4) 学分上限
            current_credit = _enrolled_credit(conn, student_id, cls["term"])
            course_credit = int(cls["credit"])
            max_credit = int(cls["max_credit"] or _config_value(conn, "max_credit", "20") or 20)
            new_credit = current_credit + course_credit
            if new_credit > max_credit:
                raise errors.ApiError(
                    "CREDIT_LIMIT_EXCEEDED",
                    detail={
                        "class_id": class_id,
                        "current_credit": current_credit,
                        "course_credit": course_credit,
                        "max_credit": max_credit,
                    },
                )

            # 5) 条件扣减防超卖：UPDATE ... WHERE enrolled < capacity
            before_enrolled = int(cls["enrolled"])
            cursor = conn.execute(
                "UPDATE classes SET enrolled = enrolled + 1 WHERE class_id = ? AND enrolled < capacity",
                (class_id,),
            )
            if cursor.rowcount == 0:
                if force_waitlist:
                    wait = _join_waitlist_tx(conn, student_id, class_id)
                    return {
                        "enroll_id": None,
                        "state": "WAITLISTED",
                        "class_id": class_id,
                        "wait_id": wait["wait_id"],
                        "credit_total": current_credit,
                        "idempotency_key": idem_key,
                        "idempotent_replay": False,
                    }
                raise errors.ApiError(
                    "CLASS_FULL",
                    detail={
                        "class_id": class_id,
                        "capacity": int(cls["capacity"]),
                        "enrolled": int(cls["enrolled"]),
                    },
                )

            # 6) 写入或复活选课记录
            prev_state = existing["state"] if existing is not None else "NOT_SELECTED"
            if existing is not None:
                enroll_id = int(existing["enroll_id"])
                conn.execute(
                    "UPDATE enrollments SET state = 'ENROLLED', idempotency_key = ?, created_at = ? WHERE enroll_id = ?",
                    (idem_key, now_iso(), enroll_id),
                )
            else:
                insert_cursor = conn.execute(
                    """
                    INSERT INTO enrollments (student_id, class_id, state, idempotency_key, created_at)
                    VALUES (?, ?, 'ENROLLED', ?, ?)
                    """,
                    (student_id, class_id, idem_key, now_iso()),
                )
                enroll_id = int(insert_cursor.lastrowid)

            # 7) 审计与业务同事务；审计失败整体回滚
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="enrollment",
                object_id=enroll_id,
                before_value={
                    "state": prev_state,
                    "class_id": class_id,
                    "class_enrolled": before_enrolled,
                },
                after_value={
                    "state": "ENROLLED",
                    "class_id": class_id,
                    "class_enrolled": before_enrolled + 1,
                    "credit_total": new_credit,
                },
                reason=reason,
            )

            return {
                "enroll_id": enroll_id,
                "state": "ENROLLED",
                "class_id": class_id,
                "credit_total": new_credit,
                "idempotency_key": idem_key,
                "idempotent_replay": False,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 候补
# ---------------------------------------------------------------------------


def join_waitlist(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    idem_key = _extract_idempotency_key(ctx.get("headers") or {}, body)

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            student = _resolve_student(conn, user)
            student_id = int(student["student_id"])
            cls = conn.execute(
                "SELECT class_id, term, capacity, enrolled FROM classes WHERE class_id = ?",
                (class_id,),
            ).fetchone()
            if cls is None:
                raise errors.ApiError("CLASS_NOT_FOUND", detail={"class_id": class_id})
            existing = conn.execute(
                "SELECT enroll_id FROM enrollments WHERE student_id = ? AND class_id = ? AND state = 'ENROLLED'",
                (student_id, class_id),
            ).fetchone()
            if existing is not None:
                raise errors.ApiError(
                    "ALREADY_ENROLLED",
                    detail={"class_id": class_id, "enroll_id": int(existing["enroll_id"])},
                )
            wait = _join_waitlist_tx(conn, student_id, class_id)
            return {
                "wait_id": wait["wait_id"],
                "state": "WAITLISTED",
                "class_id": class_id,
                "queued_at": wait["queued_at"],
                "idempotency_key": idem_key,
                "idempotent_replay": False,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 退课与候补转正
# ---------------------------------------------------------------------------


def _promote_waitlist_tx(
    conn: sqlite3.Connection, class_id: int, actor: Dict[str, Any], ctx: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """退课释放名额后按候补入队时间顺序将首位转为 ENROLLED。"""
    waiting = conn.execute(
        """
        SELECT wait_id, student_id, queued_at
        FROM waitlist
        WHERE class_id = ? AND state = 'WAITING'
        ORDER BY queued_at ASC, wait_id ASC
        """,
        (class_id,),
    ).fetchall()
    for row in waiting:
        wait_id = int(row["wait_id"])
        wait_student = int(row["student_id"])
        conn.execute("SAVEPOINT promote_wait")
        try:
            existing = conn.execute(
                "SELECT enroll_id, state FROM enrollments WHERE student_id = ? AND class_id = ?",
                (wait_student, class_id),
            ).fetchone()
            if existing is not None and existing["state"] == "ENROLLED":
                conn.execute("UPDATE waitlist SET state = 'CANCELLED' WHERE wait_id = ?", (wait_id,))
                conn.execute("RELEASE SAVEPOINT promote_wait")
                continue
            cursor = conn.execute(
                "UPDATE classes SET enrolled = enrolled + 1 WHERE class_id = ? AND enrolled < capacity",
                (class_id,),
            )
            if cursor.rowcount == 0:
                conn.execute("ROLLBACK TO SAVEPOINT promote_wait")
                conn.execute("RELEASE SAVEPOINT promote_wait")
                _log_promotion_failure(wait_id, class_id, "容量已满")
                continue
            idem_key = f"waitlist-promote-{wait_id}-{uuid.uuid4().hex[:12]}"
            now = now_iso()
            if existing is not None:
                enroll_id = int(existing["enroll_id"])
                conn.execute(
                    "UPDATE enrollments SET state = 'ENROLLED', idempotency_key = ?, created_at = ? WHERE enroll_id = ?",
                    (idem_key, now, enroll_id),
                )
            else:
                insert_cursor = conn.execute(
                    """
                    INSERT INTO enrollments (student_id, class_id, state, idempotency_key, created_at)
                    VALUES (?, ?, 'ENROLLED', ?, ?)
                    """,
                    (wait_student, class_id, idem_key, now),
                )
                enroll_id = int(insert_cursor.lastrowid)
            conn.execute("UPDATE waitlist SET state = 'PROMOTED' WHERE wait_id = ?", (wait_id,))
            audit_service.write_audit(
                conn,
                actor=actor,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="enrollment",
                object_id=enroll_id,
                before_value={"state": "WAITLISTED", "class_id": class_id, "wait_id": wait_id},
                after_value={"state": "ENROLLED", "class_id": class_id, "wait_id": wait_id},
                reason="候补转正",
            )
            conn.execute("RELEASE SAVEPOINT promote_wait")
            return {
                "wait_id": wait_id,
                "student_id": wait_student,
                "enroll_id": enroll_id,
                "state": "ENROLLED",
            }
        except errors.ApiError as exc:
            try:
                conn.execute("ROLLBACK TO SAVEPOINT promote_wait")
                conn.execute("RELEASE SAVEPOINT promote_wait")
            except sqlite3.Error:
                pass
            _log_promotion_failure(wait_id, class_id, exc.message)
            if exc.code == "AUDIT_WRITE_FAILED":
                return None
            continue
        except sqlite3.Error as exc:
            try:
                conn.execute("ROLLBACK TO SAVEPOINT promote_wait")
                conn.execute("RELEASE SAVEPOINT promote_wait")
            except sqlite3.Error:
                pass
            _log_promotion_failure(wait_id, class_id, str(exc))
            continue
    return None


def drop(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    raw_reason = body.get("reason")
    reason = raw_reason.strip() if isinstance(raw_reason, str) and raw_reason.strip() else "学生退课"

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            student = _resolve_student(conn, user)
            student_id = int(student["student_id"])
            cls = conn.execute(
                "SELECT class_id, course_id, term, capacity, enrolled FROM classes WHERE class_id = ?",
                (class_id,),
            ).fetchone()
            if cls is None:
                raise errors.ApiError("CLASS_NOT_FOUND", detail={"class_id": class_id})
            enrollment = conn.execute(
                "SELECT enroll_id, state FROM enrollments WHERE student_id = ? AND class_id = ?",
                (student_id, class_id),
            ).fetchone()
            if enrollment is None or enrollment["state"] != "ENROLLED":
                raise errors.ApiError(
                    "VALIDATION_ERROR",
                    "当前选课状态不允许退课",
                    detail={
                        "class_id": class_id,
                        "state": enrollment["state"] if enrollment is not None else "NOT_SELECTED",
                    },
                )
            enroll_id = int(enrollment["enroll_id"])
            before_enrolled = int(cls["enrolled"])
            conn.execute("UPDATE enrollments SET state = 'DROPPED' WHERE enroll_id = ?", (enroll_id,))
            cursor = conn.execute(
                "UPDATE classes SET enrolled = enrolled - 1 WHERE class_id = ? AND enrolled > 0",
                (class_id,),
            )
            after_enrolled = before_enrolled - 1 if cursor.rowcount > 0 else before_enrolled
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="enrollment",
                object_id=enroll_id,
                before_value={
                    "state": "ENROLLED",
                    "class_id": class_id,
                    "class_enrolled": before_enrolled,
                },
                after_value={
                    "state": "DROPPED",
                    "class_id": class_id,
                    "class_enrolled": after_enrolled,
                },
                reason=reason,
            )
            promoted = _promote_waitlist_tx(conn, class_id, user, ctx)
            return {
                "success": True,
                "enroll_id": enroll_id,
                "class_id": class_id,
                "state": "DROPPED",
                "enrolled": after_enrolled,
                "promoted": promoted,
                "reason": reason,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 我的选课
# ---------------------------------------------------------------------------


def my_enrollments(database: Database, ctx: Dict[str, Any]) -> Dict[str, Any]:
    user = ctx.get("user") or {}
    conn = database.connect()
    try:
        student = _resolve_student(conn, user)
        student_id = int(student["student_id"])
        rows = conn.execute(
            """
            SELECT e.enroll_id, e.class_id, e.state, e.created_at,
                   cl.class_code, cl.term, cl.room AS class_room,
                   cl.capacity, cl.enrolled, cl.teacher_id,
                   c.course_id, c.course_code, c.course_name, c.credit, c.category,
                   u.name AS teacher_name
            FROM enrollments e
            JOIN classes cl ON cl.class_id = e.class_id
            JOIN courses c ON c.course_id = cl.course_id
            JOIN users u ON u.user_id = cl.teacher_id
            WHERE e.student_id = ? AND e.state = 'ENROLLED'
            ORDER BY e.enroll_id ASC
            """,
            (student_id,),
        ).fetchall()
        schedules = _schedule_map(conn, [int(r["class_id"]) for r in rows])
        items: List[Dict[str, Any]] = []
        credit_total = 0
        for row in rows:
            class_id = int(row["class_id"])
            schedule = [
                {
                    "weekday": entry["weekday"],
                    "period_start": entry["period_start"],
                    "period_end": entry["period_end"],
                    "room": entry["room"] or row["class_room"],
                }
                for entry in schedules.get(class_id, [])
            ]
            credit_total += int(row["credit"])
            items.append(
                {
                    "enroll_id": int(row["enroll_id"]),
                    "class_id": class_id,
                    "class_code": row["class_code"],
                    "course_id": int(row["course_id"]),
                    "course_code": row["course_code"],
                    "course_name": row["course_name"],
                    "credit": int(row["credit"]),
                    "category": row["category"],
                    "teacher_id": int(row["teacher_id"]),
                    "teacher_name": row["teacher_name"],
                    "term": row["term"],
                    "capacity": int(row["capacity"]),
                    "enrolled": int(row["enrolled"]),
                    "room": row["class_room"],
                    "schedule": schedule,
                    "state": row["state"],
                    "created_at": row["created_at"],
                }
            )
        wait_rows = conn.execute(
            """
            SELECT w.wait_id, w.class_id, w.queued_at, w.state,
                   cl.class_code, cl.term, c.course_code, c.course_name, c.credit
            FROM waitlist w
            JOIN classes cl ON cl.class_id = w.class_id
            JOIN courses c ON c.course_id = cl.course_id
            WHERE w.student_id = ? AND w.state = 'WAITING'
            ORDER BY w.queued_at ASC, w.wait_id ASC
            """,
            (student_id,),
        ).fetchall()
        waitlist = [
            {
                "wait_id": int(r["wait_id"]),
                "class_id": int(r["class_id"]),
                "class_code": r["class_code"],
                "term": r["term"],
                "course_code": r["course_code"],
                "course_name": r["course_name"],
                "credit": int(r["credit"]),
                "queued_at": r["queued_at"],
                "state": r["state"],
            }
            for r in wait_rows
        ]
        max_credit = int(_config_value(conn, "max_credit", "20") or 20)
        return {
            "student_id": student_id,
            "credit_total": credit_total,
            "max_credit": max_credit,
            "items": items,
            "waitlist": waitlist,
            "total": len(items),
        }
    finally:
        conn.close()
