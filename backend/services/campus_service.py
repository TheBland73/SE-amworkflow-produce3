"""教学运行服务：排课、考试、通知、评教、培养方案与工作台统计。"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional

from backend import db as db_module
from backend import errors, middleware
from backend.db import Database
from backend.services import audit_service

ADMIN = (middleware.ROLE_ADMIN, middleware.ROLE_SYSADMIN)


def _bad(message: str, field: str = "") -> None:
    raise errors.ApiError("VALIDATION_ERROR", message, detail={"field": field})


def _int(value: Any, label: str, low: int = 0, high: int = 1000000) -> int:
    if isinstance(value, bool):
        _bad(f"{label}必须为整数")
    try:
        result = int(value)
    except (TypeError, ValueError):
        _bad(f"{label}必须为整数")
    if result < low or result > high:
        _bad(f"{label}超出范围（{low}–{high}）")
    return result


def _text(body: Dict[str, Any], key: str, label: str, limit: int = 120) -> str:
    value = body.get(key)
    if not isinstance(value, str) or not value.strip():
        _bad(f"{label}不能为空", key)
    value = value.strip()
    if len(value) > limit:
        _bad(f"{label}不能超过{limit}个字符", key)
    return value


def _audit(conn: sqlite3.Connection, ctx: Dict[str, Any], kind: str, oid: int, before: Any, after: Any, reason: str) -> None:
    audit_service.write_audit(
        conn, actor=ctx.get("user"), ip=ctx.get("ip", ""), trace_id=ctx.get("trace_id", ""),
        object_type=kind, object_id=oid, before_value=before, after_value=after, reason=reason,
    )


def _admin(ctx: Dict[str, Any]) -> None:
    if ctx["user"].get("role") not in ADMIN:
        raise errors.ApiError("FORBIDDEN", "仅教务管理员或系统管理员可执行此操作")


# ---------- 教学班与排课 ----------


def list_classes(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    where = " WHERE cl.teacher_id=?" if user.get("role") == middleware.ROLE_TEACHER else ""
    args: List[Any] = [user.get("user_id")] if where else []
    conn = database.connect()
    try:
        rows = conn.execute(
            """SELECT cl.*, c.course_code, c.course_name, c.credit, c.category, u.name AS teacher_name,
                 (SELECT COUNT(*) FROM enrollments e WHERE e.class_id=cl.class_id AND e.state='ENROLLED') AS student_count,
                 (SELECT ROUND(AVG(g.total_score),1) FROM grades g WHERE g.class_id=cl.class_id AND g.state IN ('PUBLISHED','ARCHIVED')) AS average_score,
                 (SELECT COUNT(*) FROM grades g WHERE g.class_id=cl.class_id) AS grade_count
               FROM classes cl JOIN courses c ON c.course_id=cl.course_id JOIN users u ON u.user_id=cl.teacher_id"""
            + where + " ORDER BY cl.term DESC, cl.class_code", tuple(args),
        ).fetchall()
        items = [dict(r) for r in rows]
        for item in items:
            item["student_count"] = int(item["student_count"] or 0)
            item["schedules"] = [dict(s) for s in conn.execute(
                "SELECT id, weekday, period_start, period_end, COALESCE(NULLIF(room,''),?) AS room FROM class_schedule WHERE class_id=? ORDER BY weekday, period_start",
                (item.get("room") or "", item["class_id"]),
            )]
        return {"items": items, "total": len(items), "teachers": [dict(r) for r in conn.execute(
            "SELECT user_id, name, college_id FROM users WHERE role='teacher' AND disabled=0 ORDER BY user_id"
        )]}
    finally:
        conn.close()


def save_class(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], class_id: Optional[int] = None) -> Dict[str, Any]:
    _admin(ctx)
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM classes WHERE class_id=?", (class_id,)).fetchone() if class_id else None
            if class_id and not before:
                raise errors.ApiError("NOT_FOUND", "教学班不存在")
            course_id = _int(body.get("course_id"), "课程", 1)
            teacher_id = _int(body.get("teacher_id"), "授课教师", 1)
            capacity = _int(body.get("capacity"), "容量", 1, 500)
            if not conn.execute("SELECT 1 FROM courses WHERE course_id=?", (course_id,)).fetchone():
                _bad("课程不存在", "course_id")
            if not conn.execute("SELECT 1 FROM users WHERE user_id=? AND role='teacher' AND disabled=0", (teacher_id,)).fetchone():
                _bad("授课教师不存在或不可用", "teacher_id")
            code = _text(body, "class_code", "教学班编号", 40)
            term = _text(body, "term", "学期", 20)
            room = str(body.get("room") or "").strip()[:30]
            enrolled = conn.execute("SELECT COUNT(*) FROM enrollments WHERE class_id=? AND state='ENROLLED'", (class_id or 0,)).fetchone()[0]
            if capacity < enrolled:
                _bad(f"容量不能小于已选人数（{enrolled}人）", "capacity")
            if conn.execute("SELECT 1 FROM classes WHERE class_code=? AND class_id<>COALESCE(?,0)", (code, class_id)).fetchone():
                _bad("教学班编号已存在", "class_code")
            if before:
                conn.execute("UPDATE classes SET course_id=?,class_code=?,term=?,teacher_id=?,capacity=?,room=?,enrolled=? WHERE class_id=?",
                             (course_id, code, term, teacher_id, capacity, room, enrolled, class_id))
                after = dict(conn.execute("SELECT * FROM classes WHERE class_id=?", (class_id,)).fetchone() or {})
                _audit(conn, ctx, "class", int(class_id), dict(before), after, "更新教学班")
            else:
                cur = conn.execute("INSERT INTO classes (course_id,class_code,term,teacher_id,capacity,enrolled,room,max_credit) VALUES (?,?,?,?,?,0,?,20)",
                                   (course_id, code, term, teacher_id, capacity, room))
                class_id = int(cur.lastrowid)
                after = dict(conn.execute("SELECT * FROM classes WHERE class_id=?", (class_id,)).fetchone() or {})
                _audit(conn, ctx, "class", class_id, None, after, "新增教学班")
            after["message"] = "教学班已更新" if before else "教学班已创建"
            return after
    finally:
        conn.close()


def list_schedules(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    conn = database.connect()
    try:
        term = query.get("term") or conn.execute("SELECT value FROM config WHERE key='default_term'").fetchone()[0]
        rows = conn.execute(
            """SELECT cs.*, cl.term, cl.class_code, cl.teacher_id, cl.room AS class_room, c.course_code, c.course_name, c.category, u.name AS teacher_name,
                 (SELECT COUNT(*) FROM enrollments e WHERE e.class_id=cl.class_id AND e.state='ENROLLED') AS student_count
               FROM class_schedule cs JOIN classes cl ON cl.class_id=cs.class_id
               JOIN courses c ON c.course_id=cl.course_id JOIN users u ON u.user_id=cl.teacher_id
               WHERE cl.term=? ORDER BY cs.weekday, cs.period_start""", (term,),
        ).fetchall()
        items = [dict(r) for r in rows]
        for i, a in enumerate(items):
            a["conflict"] = False
            for j, b in enumerate(items):
                if i != j and a["weekday"] == b["weekday"] and a["period_start"] <= b["period_end"] and b["period_start"] <= a["period_end"]:
                    if a["teacher_id"] == b["teacher_id"] or (a["room"] and a["room"] == b["room"]):
                        a["conflict"] = True
        return {"term": term, "items": items, "total": len(items),
                "terms": [r[0] for r in conn.execute("SELECT DISTINCT term FROM classes ORDER BY term DESC")],
                "rooms": [dict(r) for r in conn.execute("SELECT name, building, capacity FROM classrooms ORDER BY building, name")]}
    finally:
        conn.close()


def save_schedule(database: Database, ctx: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
    _admin(ctx)
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    class_id = _int(body.get("class_id"), "教学班", 1)
    weekday = _int(body.get("weekday"), "星期", 1, 7)
    start = _int(body.get("period_start"), "开始节次", 1, 12)
    end = _int(body.get("period_end"), "结束节次", 1, 12)
    if start > end:
        _bad("结束节次不能早于开始节次", "period_end")
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cl = conn.execute("SELECT * FROM classes WHERE class_id=?", (class_id,)).fetchone()
            if not cl:
                raise errors.ApiError("NOT_FOUND", "教学班不存在")
            room = str(body.get("room") or "").strip() or cl["room"] or ""
            existing = conn.execute(
                """SELECT cs.*, cl.teacher_id, cl.class_code, cl.term, c.course_name FROM class_schedule cs JOIN classes cl ON cl.class_id=cs.class_id JOIN courses c ON c.course_id=cl.course_id
                   WHERE cl.term=? AND cs.weekday=? AND cs.period_start<=? AND ?<=cs.period_end""",
                (cl["term"], weekday, end, start),
            ).fetchall()
            for slot in existing:
                same_room = bool(room) and room == (slot["room"] or cl["room"])
                if slot["class_id"] == class_id:
                    _bad(f"本教学班已有重叠时段：周{weekday} {slot['period_start']}–{slot['period_end']}节", "period_start")
                if slot["teacher_id"] == cl["teacher_id"]:
                    raise errors.ApiError("SCHEDULE_CONFLICT", f"教师时间冲突：{slot['class_code']}《{slot['course_name']}》周{weekday} {slot['period_start']}–{slot['period_end']}节")
                if same_room:
                    raise errors.ApiError("SCHEDULE_CONFLICT", f"教室 {room} 已被 {slot['class_code']} 占用（周{weekday} {slot['period_start']}–{slot['period_end']}节）")
                enrolled = {r[0] for r in conn.execute("SELECT student_id FROM enrollments WHERE class_id=? AND state='ENROLLED'", (class_id,))}
                peers = {r[0] for r in conn.execute("SELECT student_id FROM enrollments WHERE class_id=? AND state='ENROLLED'", (slot["class_id"],))}
                if enrolled & peers:
                    raise errors.ApiError("SCHEDULE_CONFLICT", f"学生课表冲突：本班学生已选 {slot['class_code']}（周{weekday} {slot['period_start']}–{slot['period_end']}节）")
            cur = conn.execute("INSERT INTO class_schedule (class_id,weekday,period_start,period_end,room) VALUES (?,?,?,?,?)", (class_id, weekday, start, end, room))
            sid = int(cur.lastrowid)
            after = dict(conn.execute("SELECT * FROM class_schedule WHERE id=?", (sid,)).fetchone() or {})
            _audit(conn, ctx, "class_schedule", sid, None, after, f"为 {cl['class_code']} 安排周{weekday} {start}–{end}节")
            return {"schedule": after, "message": "排课已保存，冲突检查通过"}
    finally:
        conn.close()


# ---------- 考试 ----------


def list_exams(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    joins = " FROM exams x JOIN classes cl ON cl.class_id=x.class_id JOIN courses c ON c.course_id=cl.course_id JOIN users t ON t.user_id=cl.teacher_id"
    role = user.get("role")
    if role == middleware.ROLE_STUDENT:
        where, args = " WHERE cl.class_id IN (SELECT class_id FROM enrollments WHERE student_id=(SELECT student_id FROM students WHERE user_id=?) AND state='ENROLLED')", (user.get("user_id"),)
    elif role == middleware.ROLE_TEACHER:
        where, args = " WHERE cl.teacher_id=?", (user.get("user_id"),)
    else:
        where, args = "", ()
    conn = database.connect()
    try:
        rows = conn.execute(
            "SELECT x.*, c.course_code, c.course_name, cl.class_code, cl.term, t.name AS teacher_name, cl.teacher_id" + joins + where + " ORDER BY x.exam_date DESC, x.start_time", args,
        ).fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows), "today": datetime.now().date().isoformat()}
    finally:
        conn.close()


def save_exam(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], exam_id: Optional[int] = None) -> Dict[str, Any]:
    _admin(ctx)
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    class_id = _int(body.get("class_id"), "教学班", 1)
    try:
        date = datetime.strptime(str(body.get("exam_date") or ""), "%Y-%m-%d").date().isoformat()
        st = datetime.strptime(str(body.get("start_time") or ""), "%H:%M").time()
        et = datetime.strptime(str(body.get("end_time") or ""), "%H:%M").time()
    except ValueError:
        _bad("考试日期须为 YYYY-MM-DD，时间须为 HH:MM", "exam_date")
    if st >= et:
        _bad("结束时间必须晚于开始时间", "end_time")
    status = str(body.get("status") or "SCHEDULED")
    if status not in ("SCHEDULED", "ONGOING", "FINISHED", "CANCELLED"):
        _bad("考试状态不合法", "status")
    values = (class_id, _text(body, "name", "考试名称", 80), _text(body, "exam_type", "考试类型", 20), date,
              st.strftime("%H:%M"), et.strftime("%H:%M"), str(body.get("room") or "").strip()[:40], str(body.get("invigilator") or "").strip()[:40], status)
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM exams WHERE exam_id=?", (exam_id,)).fetchone() if exam_id else None
            if exam_id and not before:
                raise errors.ApiError("NOT_FOUND", "考试不存在")
            if not conn.execute("SELECT 1 FROM classes WHERE class_id=?", (class_id,)).fetchone():
                _bad("教学班不存在", "class_id")
            if status != "CANCELLED":
                conflict = conn.execute("SELECT * FROM exams WHERE exam_id<>COALESCE(?,0) AND exam_date=? AND status<>'CANCELLED' AND start_time<? AND ?<end_time AND (room=? OR class_id=?)",
                                        (exam_id or 0, date, et.strftime("%H:%M"), st.strftime("%H:%M"), values[6], class_id)).fetchone()
                if conflict and (conflict["room"] == values[6] and values[6] or conflict["class_id"] == class_id):
                    raise errors.ApiError("EXAM_CONFLICT", f"考试安排冲突：{conflict['name']}（{conflict['start_time']}–{conflict['end_time']}）")
            if before:
                conn.execute("UPDATE exams SET class_id=?,name=?,exam_type=?,exam_date=?,start_time=?,end_time=?,room=?,invigilator=?,status=? WHERE exam_id=?", (*values, exam_id))
                _audit(conn, ctx, "exam", int(exam_id), dict(before), values, "更新考试安排")
            else:
                cur = conn.execute("INSERT INTO exams (class_id,name,exam_type,exam_date,start_time,end_time,room,invigilator,status) VALUES (?,?,?,?,?,?,?,?,?)", values)
                exam_id = int(cur.lastrowid)
                _audit(conn, ctx, "exam", exam_id, None, values, "安排考试")
            after = dict(conn.execute("SELECT * FROM exams WHERE exam_id=?", (exam_id,)).fetchone() or {})
            after["message"] = "考试安排已更新" if before else "考试已安排"
            return after
    finally:
        conn.close()


# ---------- 通知 ----------


def list_announcements(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    where = "" if (query.get("all") == "1" and user.get("role") in ADMIN + (middleware.ROLE_COLLEGE_ADMIN,)) else " WHERE (a.target_role IS NULL OR a.target_role='' OR a.target_role='all' OR a.target_role=?)"
    args = () if not where else (user.get("role"),)
    conn = database.connect()
    try:
        rows = conn.execute(
            "SELECT a.*, u.name AS publisher_name FROM announcements a LEFT JOIN users u ON u.user_id=a.publisher_id" + where + " ORDER BY a.pinned DESC, a.published_at DESC, a.announcement_id DESC", args,
        ).fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows)}
    finally:
        conn.close()


def save_announcement(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], announcement_id: Optional[int] = None) -> Dict[str, Any]:
    if ctx["user"].get("role") not in ADMIN + (middleware.ROLE_COLLEGE_ADMIN,):
        raise errors.ApiError("FORBIDDEN", "当前角色无权发布通知")
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    target = str(body.get("target_role") or "all")
    if target not in ("all", "student", "teacher", "admin", "college_admin", "leader"):
        _bad("通知对象不合法", "target_role")
    values = (_text(body, "title", "标题", 100), _text(body, "content", "正文", 2000), _text(body, "category", "分类", 20),
              1 if body.get("pinned") else 0, target or "all", str(body.get("published_at") or db_module.now_iso()).strip()[:40])
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM announcements WHERE announcement_id=?", (announcement_id,)).fetchone() if announcement_id else None
            if announcement_id and not before:
                raise errors.ApiError("NOT_FOUND", "通知不存在")
            if before:
                conn.execute("UPDATE announcements SET title=?,content=?,category=?,pinned=?,target_role=?,published_at=? WHERE announcement_id=?", (*values, announcement_id))
                _audit(conn, ctx, "announcement", int(announcement_id), dict(before), values, "更新通知")
            else:
                cur = conn.execute("INSERT INTO announcements (title,content,category,pinned,target_role,published_at,publisher_id) VALUES (?,?,?,?,?,?,?)", (*values, ctx["user"].get("user_id")))
                announcement_id = int(cur.lastrowid)
                _audit(conn, ctx, "announcement", announcement_id, None, values, "发布通知")
            after = dict(conn.execute("SELECT * FROM announcements WHERE announcement_id=?", (announcement_id,)).fetchone() or {})
            after["message"] = "通知已更新" if before else "通知已发布"
            return after
    finally:
        conn.close()


# ---------- 学生评教 ----------


def list_evaluations(database: Database, user: Dict[str, Any]) -> Dict[str, Any]:
    role = user.get("role")
    conn = database.connect()
    try:
        if role == middleware.ROLE_STUDENT:
            rows = conn.execute(
                """SELECT e.*, cl.class_code, cl.term, c.course_code, c.course_name, t.name AS teacher_name
                   FROM evaluations e JOIN classes cl ON cl.class_id=e.class_id JOIN courses c ON c.course_id=cl.course_id JOIN users t ON t.user_id=cl.teacher_id
                   WHERE e.student_id=(SELECT student_id FROM students WHERE user_id=?) ORDER BY e.created_at DESC""", (user.get("user_id"),),
            ).fetchall()
            courses = conn.execute(
                """SELECT cl.class_id, cl.class_code, cl.term, c.course_code, c.course_name, t.name AS teacher_name,
                     (SELECT evaluation_id FROM evaluations e WHERE e.class_id=cl.class_id AND e.student_id=s.student_id) AS evaluation_id
                   FROM students s JOIN enrollments en ON en.student_id=s.student_id AND en.state='ENROLLED'
                   JOIN classes cl ON cl.class_id=en.class_id JOIN courses c ON c.course_id=cl.course_id JOIN users t ON t.user_id=cl.teacher_id
                   WHERE s.user_id=? ORDER BY c.course_code""", (user.get("user_id"),),
            ).fetchall()
            return {"items": [dict(r) for r in rows], "courses": [dict(r) for r in courses], "total": len(rows)}
        where = " WHERE cl.teacher_id=?" if role == middleware.ROLE_TEACHER else ""
        args = (user.get("user_id"),) if where else ()
        rows = conn.execute(
            "SELECT e.*, cl.class_code, cl.term, c.course_code, c.course_name, t.name AS teacher_name, s.name AS student_name FROM evaluations e JOIN classes cl ON cl.class_id=e.class_id JOIN courses c ON c.course_id=cl.course_id JOIN users t ON t.user_id=cl.teacher_id JOIN students s ON s.student_id=e.student_id"
            + where + " ORDER BY e.created_at DESC", args,
        ).fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows)}
    finally:
        conn.close()


def submit_evaluation(database: Database, ctx: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    class_id = _int(body.get("class_id"), "教学班", 1)
    scores = [_int(body.get(k), label, 1, 5) for k, label in (("teaching_score", "教学态度"), ("content_score", "教学内容"), ("workload_score", "作业与考核"))]
    comment = str(body.get("comment") or "").strip()[:500]
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            student = conn.execute("SELECT student_id, name FROM students WHERE user_id=?", (ctx["user"].get("user_id"),)).fetchone()
            if not student:
                raise errors.ApiError("FORBIDDEN", "仅学生本人可提交评教")
            if not conn.execute("SELECT 1 FROM enrollments WHERE student_id=? AND class_id=? AND state='ENROLLED'", (student["student_id"], class_id)).fetchone():
                raise errors.ApiError("FORBIDDEN", "只能评价本人已选课程")
            if conn.execute("SELECT 1 FROM evaluations WHERE student_id=? AND class_id=?", (student["student_id"], class_id)).fetchone():
                raise errors.ApiError("ALREADY_EXISTS", "该课程评教已提交，感谢参与")
            cur = conn.execute("INSERT INTO evaluations (student_id,class_id,teaching_score,content_score,workload_score,comment) VALUES (?,?,?,?,?,?)",
                               (student["student_id"], class_id, *scores, comment))
            eid = int(cur.lastrowid)
            _audit(conn, ctx, "evaluation", eid, None, {"class_id": class_id, "scores": scores}, "学生提交评教")
            result = dict(conn.execute("SELECT * FROM evaluations WHERE evaluation_id=?", (eid,)).fetchone() or {})
            result["message"] = "评教已提交，感谢你的真实反馈"
            return result
    finally:
        conn.close()


# ---------- 培养方案与达成度 ----------


def _requirements(conn: sqlite3.Connection, major_id: int) -> List[Dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        """SELECT pr.*, c.course_code, c.course_name, c.credit, c.category FROM program_requirements pr JOIN courses c ON c.course_id=pr.course_id
           WHERE pr.major_id=? ORDER BY pr.requirement_type, c.course_code""", (major_id,),
    )]


def get_requirements(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    conn = database.connect()
    try:
        major_id = _int(query.get("major_id") or 1, "专业", 1)
        progress = None
        if user.get("role") == middleware.ROLE_STUDENT:
            student = conn.execute("SELECT student_id, major_id FROM students WHERE user_id=?", (user.get("user_id"),)).fetchone()
            if student:
                major_id = int(student["major_id"])
                rows = _requirements(conn, major_id)
                passed = {r["course_id"]: r for r in conn.execute(
                    """SELECT DISTINCT c.course_id, MAX(g.total_score) AS best FROM grades g JOIN classes cl ON cl.class_id=g.class_id JOIN courses c ON c.course_id=cl.course_id
                       JOIN students s ON s.student_id=g.student_id WHERE s.student_id=? AND g.state IN ('PUBLISHED','ARCHIVED') AND g.total_score>=60 GROUP BY c.course_id""", (student["student_id"],),
                )}
                for row in rows:
                    hit = passed.get(row["course_id"])
                    row["passed"] = hit is not None
                    row["score"] = hit["best"] if hit is not None else None
                required = sum(float(r["credit"]) for r in rows)
                earned = sum(float(r["credit"]) for r in rows if r["passed"])
                progress = {"required_credits": required, "earned_credits": earned, "rate": round(earned / required * 100, 1) if required else 0, "passed": sum(1 for r in rows if r["passed"]), "total": len(rows)}
        return {"major_id": major_id, "items": _requirements(conn, major_id), "progress": progress,
                "majors": [dict(r) for r in conn.execute("SELECT * FROM majors ORDER BY major_id")]}
    finally:
        conn.close()


def save_requirement(database: Database, ctx: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
    _admin(ctx)
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    major_id, course_id = _int(body.get("major_id"), "专业", 1), _int(body.get("course_id"), "课程", 1)
    kind = str(body.get("requirement_type") or "必修")
    if kind not in ("必修", "选修", "实践", "通识"):
        _bad("课程模块不合法", "requirement_type")
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            if not conn.execute("SELECT 1 FROM majors WHERE major_id=?", (major_id,)).fetchone() or not conn.execute("SELECT 1 FROM courses WHERE course_id=?", (course_id,)).fetchone():
                _bad("专业或课程不存在")
            if conn.execute("SELECT 1 FROM program_requirements WHERE major_id=? AND course_id=?", (major_id, course_id)).fetchone():
                _bad("该课程已纳入培养方案")
            credit = conn.execute("SELECT credit FROM courses WHERE course_id=?", (course_id,)).fetchone()[0]
            cur = conn.execute("INSERT INTO program_requirements (major_id,course_id,requirement_type,min_credit) VALUES (?,?,?,?)", (major_id, course_id, kind, credit))
            rid = int(cur.lastrowid)
            _audit(conn, ctx, "program_requirement", rid, None, {"major_id": major_id, "course_id": course_id, "type": kind}, "维护培养方案")
            return {"requirement_id": rid, "message": "培养方案已更新"}
    finally:
        conn.close()


# ---------- 工作台聚合 ----------


def teacher_workbench(database: Database, user: Dict[str, Any]) -> Dict[str, Any]:
    uid = user.get("user_id")
    conn = database.connect()
    try:
        classes = conn.execute(
            """SELECT cl.class_id, cl.class_code, cl.term, cl.room, cl.capacity, c.course_code, c.course_name, c.credit,
                 (SELECT COUNT(*) FROM enrollments e WHERE e.class_id=cl.class_id AND e.state='ENROLLED') AS student_count,
                 (SELECT COUNT(*) FROM grades g WHERE g.class_id=cl.class_id AND g.state IN ('DRAFT','SUBMITTED')) AS pending_grades,
                 (SELECT ROUND(AVG(g.total_score),1) FROM grades g WHERE g.class_id=cl.class_id AND g.state IN ('PUBLISHED','ARCHIVED')) AS average_score
               FROM classes cl JOIN courses c ON c.course_id=cl.course_id WHERE cl.teacher_id=? ORDER BY cl.class_code""", (uid,),
        ).fetchall()
        class_ids = [r["class_id"] for r in classes]
        marks = ",".join("?" for _ in class_ids) or "NULL"
        students = conn.execute(f"SELECT COUNT(DISTINCT student_id) FROM enrollments WHERE state='ENROLLED' AND class_id IN ({marks})", class_ids).fetchone()[0]
        graded = conn.execute(f"SELECT COUNT(*) FROM grades WHERE state IN ('PUBLISHED','ARCHIVED') AND class_id IN ({marks})", class_ids).fetchone()[0]
        pending = conn.execute(f"SELECT COUNT(*) FROM grades WHERE state IN ('DRAFT','SUBMITTED') AND class_id IN ({marks})", class_ids).fetchone()[0]
        avg = conn.execute(f"SELECT ROUND(AVG(total_score),1) FROM grades WHERE state IN ('PUBLISHED','ARCHIVED') AND class_id IN ({marks})", class_ids).fetchone()[0]
        exams = conn.execute(f"SELECT COUNT(*) FROM exams WHERE class_id IN ({marks}) AND status IN ('SCHEDULED','ONGOING')", class_ids).fetchone()[0]
        items = [dict(r) for r in classes]
        return {"stats": {"classes": len(items), "students": int(students), "published": int(graded), "pending": int(pending), "average": avg or 0, "exams": int(exams)}, "classes": items}
    finally:
        conn.close()


def admin_workbench(database: Database, user: Dict[str, Any]) -> Dict[str, Any]:
    role = user.get("role")
    conn = database.connect()
    try:
        college = user.get("college_id") if role == middleware.ROLE_COLLEGE_ADMIN else None
        student_filter = " WHERE college_id=?" if college else ""
        cfilter = " WHERE college_id=?" if college else ""
        cargs = (college,) if college else ()
        stats = {
            "students": conn.execute("SELECT COUNT(*) FROM students" + student_filter, cargs).fetchone()[0],
            "courses": conn.execute("SELECT COUNT(*) FROM courses" + cfilter, cargs).fetchone()[0],
            "classes": conn.execute("SELECT COUNT(*) FROM classes cl JOIN courses c ON c.course_id=cl.course_id" + (" WHERE c.college_id=?" if college else ""), cargs).fetchone()[0],
            "teachers": conn.execute("SELECT COUNT(*) FROM users WHERE role='teacher' AND disabled=0").fetchone()[0],
            "enrollments": conn.execute("SELECT COUNT(*) FROM enrollments en JOIN classes cl ON cl.class_id=en.class_id JOIN courses c ON c.course_id=cl.course_id WHERE en.state='ENROLLED'" + (" AND c.college_id=?" if college else ""), cargs).fetchone()[0],
            "published": conn.execute("SELECT COUNT(*) FROM grades WHERE state IN ('PUBLISHED','ARCHIVED')").fetchone()[0],
            "pending": conn.execute("SELECT COUNT(*) FROM grades WHERE state IN ('DRAFT','SUBMITTED')").fetchone()[0],
            "average": conn.execute("SELECT COALESCE(ROUND(AVG(total_score),1),0) FROM grades WHERE state IN ('PUBLISHED','ARCHIVED')").fetchone()[0],
            "pass_rate": conn.execute("SELECT COALESCE(ROUND(AVG(CASE WHEN total_score>=60 THEN 100.0 ELSE 0 END),1),0) FROM grades WHERE state IN ('PUBLISHED','ARCHIVED')").fetchone()[0],
        }
        distribution = [dict(r) for r in conn.execute(
            "SELECT co.name, COUNT(s.student_id) AS students FROM colleges co LEFT JOIN students s ON s.college_id=co.college_id GROUP BY co.college_id ORDER BY students DESC"
        )]
        score_bands = [dict(r) for r in conn.execute(
            """SELECT CASE WHEN total_score>=90 THEN '90–100' WHEN total_score>=80 THEN '80–89' WHEN total_score>=70 THEN '70–79' WHEN total_score>=60 THEN '60–69' ELSE '60以下' END AS band, COUNT(*) AS n
               FROM grades WHERE state IN ('PUBLISHED','ARCHIVED') GROUP BY band ORDER BY band DESC"""
        )]
        recent = [dict(r) for r in conn.execute(
            "SELECT audit_id, actor_name, actor_role, operated_at, object_type, object_id, reason FROM audit_logs ORDER BY audit_id DESC LIMIT 8"
        )]
        announcements = [dict(r) for r in conn.execute(
            "SELECT announcement_id, title, category, pinned, published_at FROM announcements WHERE (target_role IS NULL OR target_role='all' OR target_role=?) ORDER BY pinned DESC, published_at DESC LIMIT 4", (role,),
        )]
        classes = [dict(r) for r in conn.execute(
            """SELECT cl.class_id, cl.class_code, cl.term, cl.room, c.course_code, c.course_name, u.name AS teacher_name,
                 (SELECT COUNT(*) FROM enrollments e WHERE e.class_id=cl.class_id AND e.state='ENROLLED') AS student_count,
                 (SELECT COUNT(*) FROM class_schedule s WHERE s.class_id=cl.class_id) AS weekly_slots
               FROM classes cl JOIN courses c ON c.course_id=cl.course_id JOIN users u ON u.user_id=cl.teacher_id ORDER BY cl.class_id LIMIT 12"""
        )]
        return {"stats": stats, "distribution": distribution, "score_bands": score_bands, "recent": recent, "announcements": announcements, "classes": classes}
    finally:
        conn.close()
