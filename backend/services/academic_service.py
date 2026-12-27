"""学籍、课程库、教学资源与教材服务（所有写操作同事务留痕）。"""

from __future__ import annotations

import sqlite3
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend import db as db_module
from backend import errors, middleware
from backend.db import Database, now_iso
from backend.services import audit_service

ADMIN_ROLES = (middleware.ROLE_ADMIN, middleware.ROLE_SYSADMIN)
STUDENT_STATUSES = ("ACTIVE", "SUSPENDED", "EXCHANGE", "GRADUATED")


def _bad(message: str, field: str = "") -> None:
    raise errors.ApiError("VALIDATION_ERROR", message, detail={"field": field})


def _int(value: Any, label: str, *, low: Optional[int] = None, high: Optional[int] = None) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        _bad(f"{label}必须为整数")
    try:
        number = int(value)
    except (TypeError, ValueError):
        _bad(f"{label}必须为整数")
    if low is not None and number < low:
        _bad(f"{label}不能小于{low}")
    if high is not None and number > high:
        _bad(f"{label}不能大于{high}")
    return number


def _text(body: Dict[str, Any], key: str, label: str, max_len: int = 120) -> str:
    value = body.get(key)
    if not isinstance(value, str) or not value.strip():
        _bad(f"{label}不能为空", key)
    value = value.strip()
    if len(value) > max_len:
        _bad(f"{label}不能超过{max_len}个字符", key)
    return value


def _audit(conn: sqlite3.Connection, ctx: Dict[str, Any], kind: str, object_id: int,
           before: Any, after: Any, reason: str = "") -> None:
    audit_service.write_audit(
        conn, actor=ctx.get("user"), ip=ctx.get("ip", ""), trace_id=ctx.get("trace_id", ""),
        object_type=kind, object_id=object_id, before_value=before, after_value=after, reason=reason,
    )


def meta(database: Database) -> Dict[str, Any]:
    conn = database.connect()
    try:
        colleges = [dict(r) for r in conn.execute("SELECT college_id, name FROM colleges ORDER BY college_id")]
        majors = [dict(r) for r in conn.execute("SELECT major_id, college_id, name FROM majors ORDER BY major_id")]
        terms = [r[0] for r in conn.execute("SELECT DISTINCT term FROM classes ORDER BY term DESC")]
        return {"colleges": colleges, "majors": majors, "terms": terms, "student_statuses": list(STUDENT_STATUSES)}
    finally:
        conn.close()


# ---------- 学籍 ----------


def list_students(database: Database, user: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    role = user.get("role")
    clauses: List[str] = []
    args: List[Any] = []
    if role == middleware.ROLE_STUDENT:
        clauses.append("s.user_id = ?")
        args.append(user["user_id"])
    elif role == middleware.ROLE_TEACHER:
        clauses.append("EXISTS (SELECT 1 FROM enrollments e JOIN classes c ON c.class_id=e.class_id WHERE e.student_id=s.student_id AND e.state='ENROLLED' AND c.teacher_id=?)")
        args.append(user["user_id"])
    elif role == middleware.ROLE_COLLEGE_ADMIN:
        clauses.append("s.college_id = ?")
        args.append(user.get("college_id"))
    keyword = str(query.get("keyword") or "").strip()
    if keyword:
        clauses.append("(s.name LIKE ? OR s.student_no LIKE ?)")
        args.extend([f"%{keyword}%", f"%{keyword}%"])
    if query.get("college_id"):
        clauses.append("s.college_id = ?")
        args.append(_int(query["college_id"], "学院"))
    if query.get("major_id"):
        clauses.append("s.major_id = ?")
        args.append(_int(query["major_id"], "专业"))
    if query.get("grade"):
        clauses.append("s.grade = ?")
        args.append(_int(query["grade"], "年级"))
    if query.get("status"):
        if query["status"] not in STUDENT_STATUSES:
            _bad("学籍状态不合法", "status")
        clauses.append("s.status = ?")
        args.append(query["status"])
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    page = max(1, _int(query.get("page") or 1, "页码", low=1))
    size = min(100, max(1, _int(query.get("page_size") or 10, "每页条数", low=1)))
    conn = database.connect()
    try:
        total = conn.execute("SELECT COUNT(*) FROM students s" + where, tuple(args)).fetchone()[0]
        rows = conn.execute(
            """SELECT s.student_id, s.student_no, s.name, s.grade, s.status, s.user_id,
                      s.college_id, co.name AS college_name, s.major_id, m.name AS major_name,
                      u.username,
                      (SELECT COUNT(*) FROM enrollments e WHERE e.student_id=s.student_id AND e.state='ENROLLED') AS course_count,
                      (SELECT ROUND(AVG(g.total_score),1) FROM grades g WHERE g.student_id=s.student_id AND g.state IN ('PUBLISHED','ARCHIVED')) AS average_score
               FROM students s JOIN colleges co ON co.college_id=s.college_id
               JOIN majors m ON m.major_id=s.major_id LEFT JOIN users u ON u.user_id=s.user_id"""
            + where + " ORDER BY s.student_no LIMIT ? OFFSET ?",
            (*args, size, (page - 1) * size),
        ).fetchall()
        summary_rows = conn.execute(
            "SELECT status, COUNT(*) AS n FROM students GROUP BY status"
        ).fetchall()
        return {
            "items": [dict(r) for r in rows], "total": total, "page": page, "page_size": size,
            "summary": {r["status"]: r["n"] for r in summary_rows},
        }
    finally:
        conn.close()


def _student_payload(conn: sqlite3.Connection, body: Dict[str, Any], existing: Optional[sqlite3.Row] = None) -> Dict[str, Any]:
    merged = dict(existing) if existing else {}
    merged.update(body)
    student_no = _text(merged, "student_no", "学号", 20)
    name = _text(merged, "name", "姓名", 30)
    college_id = _int(merged.get("college_id"), "学院", low=1)
    major_id = _int(merged.get("major_id"), "专业", low=1)
    grade = _int(merged.get("grade"), "年级", low=2000, high=2100)
    status = str(merged.get("status") or "ACTIVE")
    if status not in STUDENT_STATUSES:
        _bad("学籍状态不合法", "status")
    major = conn.execute("SELECT college_id FROM majors WHERE major_id=?", (major_id,)).fetchone()
    if not major:
        _bad("专业不存在", "major_id")
    if major["college_id"] != college_id:
        _bad("所选专业不属于该学院", "major_id")
    return {"student_no": student_no, "name": name, "college_id": college_id, "major_id": major_id, "grade": grade, "status": status}


def save_student(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], student_id: Optional[int] = None) -> Dict[str, Any]:
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    user = ctx["user"]
    role = user.get("role")
    if role not in ADMIN_ROLES + (middleware.ROLE_COLLEGE_ADMIN,):
        raise errors.ApiError("FORBIDDEN", "当前角色无权维护学籍")
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM students WHERE student_id=?", (student_id,)).fetchone() if student_id else None
            if student_id and not before:
                raise errors.ApiError("NOT_FOUND", "学生不存在")
            values = _student_payload(conn, body, before)
            if role == middleware.ROLE_COLLEGE_ADMIN:
                if int(user.get("college_id") or 0) != values["college_id"] or (before and before["college_id"] != values["college_id"]):
                    raise errors.ApiError("FORBIDDEN", "院系管理员只能维护本学院学生")
            duplicate = conn.execute("SELECT student_id FROM students WHERE student_no=? AND student_id<>COALESCE(?,0)", (values["student_no"], student_id)).fetchone()
            if duplicate:
                _bad("学号已存在", "student_no")
            if before:
                sets = ", ".join(f"{k}=?" for k in values)
                conn.execute(f"UPDATE students SET {sets} WHERE student_id=?", (*values.values(), student_id))
                new = conn.execute("SELECT * FROM students WHERE student_id=?", (student_id,)).fetchone()
                _audit(conn, ctx, "student", int(student_id), dict(before), dict(new), str(body.get("reason") or "更新学籍信息"))
            else:
                cur = conn.execute(
                    "INSERT INTO students (student_no,name,college_id,major_id,grade,user_id,status) VALUES (?,?,?,?,?,NULL,?)",
                    (values["student_no"], values["name"], values["college_id"], values["major_id"], values["grade"], values["status"]),
                )
                student_id = int(cur.lastrowid)
                new = conn.execute("SELECT * FROM students WHERE student_id=?", (student_id,)).fetchone()
                _audit(conn, ctx, "student", student_id, None, dict(new), "新增学生学籍")
            result = dict(new or {})
        result["message"] = "学籍信息已更新" if before else "学生已创建"
        return result
    finally:
        conn.close()


# ---------- 课程库与教学班 ----------


def list_catalog(database: Database, query: Dict[str, str]) -> Dict[str, Any]:
    clauses: List[str] = []
    args: List[Any] = []
    kw = str(query.get("keyword") or "").strip()
    if kw:
        clauses.append("(c.course_code LIKE ? OR c.course_name LIKE ?)")
        args.extend([f"%{kw}%", f"%{kw}%"])
    if query.get("college_id"):
        clauses.append("c.college_id=?")
        args.append(_int(query["college_id"], "学院"))
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    conn = database.connect()
    try:
        rows = conn.execute(
            """SELECT c.*, co.name AS college_name,
                 (SELECT COUNT(*) FROM classes cl WHERE cl.course_id=c.course_id) AS class_count,
                 (SELECT COALESCE(SUM(cl.enrolled),0) FROM classes cl WHERE cl.course_id=c.course_id) AS enrolled_total,
                 (SELECT COUNT(*) FROM textbooks t WHERE t.course_id=c.course_id) AS textbook_count
               FROM courses c JOIN colleges co ON co.college_id=c.college_id"""
            + where + " ORDER BY c.course_code", tuple(args),
        ).fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows)}
    finally:
        conn.close()


def save_course(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], course_id: Optional[int] = None) -> Dict[str, Any]:
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    user = ctx["user"]
    if user.get("role") not in ADMIN_ROLES + (middleware.ROLE_COLLEGE_ADMIN,):
        raise errors.ApiError("FORBIDDEN", "当前角色无权维护课程库")
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM courses WHERE course_id=?", (course_id,)).fetchone() if course_id else None
            if course_id and not before:
                raise errors.ApiError("NOT_FOUND", "课程不存在")
            code = _text(body, "course_code", "课程号", 20).upper()
            if not all(ch.isalnum() or ch in "-_" for ch in code):
                _bad("课程号仅支持字母、数字、横线与下划线", "course_code")
            values = {
                "course_code": code, "course_name": _text(body, "course_name", "课程名称", 60),
                "credit": _int(body.get("credit"), "学分", low=1, high=12), "category": _text(body, "category", "课程性质", 20),
                "college_id": _int(body.get("college_id"), "开课学院", low=1),
            }
            if not conn.execute("SELECT 1 FROM colleges WHERE college_id=?", (values["college_id"],)).fetchone():
                _bad("开课学院不存在", "college_id")
            if user.get("role") == middleware.ROLE_COLLEGE_ADMIN and values["college_id"] != user.get("college_id"):
                raise errors.ApiError("FORBIDDEN", "院系管理员只能维护本学院课程")
            if before and conn.execute("SELECT 1 FROM classes WHERE course_id=? AND enrolled>0", (course_id,)).fetchone() and values["credit"] != before["credit"]:
                raise errors.ApiError("VALIDATION_ERROR", "已有学生选课，不能修改学分")
            dup = conn.execute("SELECT course_id FROM courses WHERE course_code=? AND course_id<>COALESCE(?,0)", (code, course_id)).fetchone()
            if dup:
                _bad("课程号已存在", "course_code")
            if before:
                conn.execute("UPDATE courses SET course_code=?,course_name=?,credit=?,category=?,college_id=? WHERE course_id=?",
                             (*values.values(), course_id))
                _audit(conn, ctx, "course", int(course_id), dict(before), values, "更新课程库")
            else:
                cur = conn.execute("INSERT INTO courses (course_code,course_name,credit,category,college_id) VALUES (?,?,?,?,?)", tuple(values.values()))
                course_id = int(cur.lastrowid)
                _audit(conn, ctx, "course", course_id, None, values, "新增课程")
            result = dict(conn.execute("SELECT * FROM courses WHERE course_id=?", (course_id,)).fetchone() or {})
            result["message"] = "课程已更新" if before else "课程已创建"
            return result
    finally:
        conn.close()


def list_classrooms(database: Database) -> Dict[str, Any]:
    conn = database.connect()
    try:
        rows = conn.execute("SELECT * FROM classrooms ORDER BY building, name").fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows)}
    finally:
        conn.close()


def save_classroom(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], room_id: Optional[int] = None) -> Dict[str, Any]:
    if ctx["user"].get("role") not in ADMIN_ROLES:
        raise errors.ApiError("FORBIDDEN", "仅教务管理员或系统管理员可维护教室")
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    values = {
        "name": _text(body, "name", "教室名称", 30), "building": _text(body, "building", "教学楼", 40),
        "capacity": _int(body.get("capacity"), "容量", low=1, high=1000),
        "kind": _text(body, "kind", "教室类型", 30), "equipment": str(body.get("equipment") or "").strip()[:200],
    }
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM classrooms WHERE room_id=?", (room_id,)).fetchone() if room_id else None
            if room_id and not before:
                raise errors.ApiError("NOT_FOUND", "教室不存在")
            if conn.execute("SELECT 1 FROM classrooms WHERE name=? AND room_id<>COALESCE(?,0)", (values["name"], room_id)).fetchone():
                _bad("教室名称已存在", "name")
            if before:
                conn.execute("UPDATE classrooms SET name=?,building=?,capacity=?,kind=?,equipment=? WHERE room_id=?", (*values.values(), room_id))
                _audit(conn, ctx, "classroom", int(room_id), dict(before), values, "更新教室资料")
            else:
                cur = conn.execute("INSERT INTO classrooms (name,building,capacity,kind,equipment) VALUES (?,?,?,?,?)", tuple(values.values()))
                room_id = int(cur.lastrowid)
                _audit(conn, ctx, "classroom", room_id, None, values, "新增教室")
            out = dict(conn.execute("SELECT * FROM classrooms WHERE room_id=?", (room_id,)).fetchone() or {})
            out["message"] = "教室已更新" if before else "教室已创建"
            return out
    finally:
        conn.close()


def list_textbooks(database: Database, query: Dict[str, str]) -> Dict[str, Any]:
    kw = str(query.get("keyword") or "").strip()
    args: List[Any] = []
    where = ""
    if kw:
        where = " WHERE t.title LIKE ? OR t.isbn LIKE ? OR c.course_name LIKE ?"
        args = [f"%{kw}%"] * 3
    conn = database.connect()
    try:
        rows = conn.execute(
            "SELECT t.*, c.course_code, c.course_name FROM textbooks t JOIN courses c ON c.course_id=t.course_id"
            + where + " ORDER BY t.textbook_id", tuple(args)
        ).fetchall()
        return {"items": [dict(r) for r in rows], "total": len(rows)}
    finally:
        conn.close()


def save_textbook(database: Database, ctx: Dict[str, Any], body: Dict[str, Any], textbook_id: Optional[int] = None) -> Dict[str, Any]:
    if ctx["user"].get("role") not in ADMIN_ROLES:
        raise errors.ApiError("FORBIDDEN", "仅教务管理员或系统管理员可维护教材")
    if not isinstance(body, dict):
        _bad("请求体必须为对象")
    try:
        price = round(float(body.get("price") or 0), 2)
    except (TypeError, ValueError):
        _bad("单价必须为数字", "price")
    if price < 0 or price > 100000:
        _bad("单价超出合理范围", "price")
    values = {
        "course_id": _int(body.get("course_id"), "课程", low=1), "title": _text(body, "title", "教材名称", 100),
        "isbn": _text(body, "isbn", "ISBN", 30), "author": str(body.get("author") or "").strip()[:80],
        "publisher": str(body.get("publisher") or "").strip()[:80], "edition": str(body.get("edition") or "").strip()[:30],
        "price": price, "stock": _int(body.get("stock") if body.get("stock") is not None else 0, "库存", low=0, high=100000),
    }
    conn = database.connect()
    try:
        with db_module.transaction(conn):
            before = conn.execute("SELECT * FROM textbooks WHERE textbook_id=?", (textbook_id,)).fetchone() if textbook_id else None
            if textbook_id and not before:
                raise errors.ApiError("NOT_FOUND", "教材不存在")
            if not conn.execute("SELECT 1 FROM courses WHERE course_id=?", (values["course_id"],)).fetchone():
                _bad("课程不存在", "course_id")
            if conn.execute("SELECT 1 FROM textbooks WHERE isbn=? AND textbook_id<>COALESCE(?,0)", (values["isbn"], textbook_id)).fetchone():
                _bad("ISBN 已存在", "isbn")
            if before:
                conn.execute("UPDATE textbooks SET course_id=?,title=?,isbn=?,author=?,publisher=?,edition=?,price=?,stock=? WHERE textbook_id=?", (*values.values(), textbook_id))
                _audit(conn, ctx, "textbook", int(textbook_id), dict(before), values, "更新教材")
            else:
                cur = conn.execute("INSERT INTO textbooks (course_id,title,isbn,author,publisher,edition,price,stock) VALUES (?,?,?,?,?,?,?,?)", tuple(values.values()))
                textbook_id = int(cur.lastrowid)
                _audit(conn, ctx, "textbook", textbook_id, None, values, "新增教材")
            out = dict(conn.execute("SELECT * FROM textbooks WHERE textbook_id=?", (textbook_id,)).fetchone() or {})
            out["message"] = "教材已更新" if before else "教材已创建"
            return out
    finally:
        conn.close()
