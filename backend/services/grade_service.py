"""成绩服务：录入草稿、提交、审核、发布、归档、已发布修改与状态机。

规则来源：冻结 spec.md 1.6、1.7、2.2 与 design.md 第 3 节。
- 总评 = usual_score * usual_weight + final_score * final_weight（权重存 config，默认 0.4/0.6）。
- 成绩必须为 0–100 的整数，越界返回 GRADE_OUT_OF_RANGE 且 detail.row_index 指明出错行，不允许部分保存。
- 仅任课教师可草稿/提交；教务管理员（及系统管理员）可审核/发布；院系管理员仅可审核本院系。
- 已发布成绩修改需 confirm=true 与 reason，缺任一返回 AMEND_CONFIRM_REQUIRED。
- 成绩发布与已发布修改写审计，且与状态变更同事务；审计失败整体回滚并返回 AUDIT_WRITE_FAILED。
- 审计必记操作仅包括：选课、退课、成绩发布、已发布成绩修改；草稿/提交/审核不写审计。
"""

from __future__ import annotations

import sqlite3
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend import db as db_module
from backend import errors, middleware
from backend.db import Database
from backend.services import audit_service

# 成绩状态机状态常量（与 schema.sql / spec.md 2.2 一致）
STATE_NOT_ENTERED = "NOT_ENTERED"
STATE_DRAFT = "DRAFT"
STATE_SUBMITTED = "SUBMITTED"
STATE_REVIEWED = "REVIEWED"
STATE_PUBLISHED = "PUBLISHED"
STATE_ARCHIVED = "ARCHIVED"

GRADE_STATES = (
    STATE_NOT_ENTERED,
    STATE_DRAFT,
    STATE_SUBMITTED,
    STATE_REVIEWED,
    STATE_PUBLISHED,
    STATE_ARCHIVED,
)

# 允许的状态转移白名单（当前状态 -> 允许的下一状态集合）
TRANSITIONS: Dict[str, Tuple[str, ...]] = {
    STATE_NOT_ENTERED: (STATE_DRAFT,),
    STATE_DRAFT: (STATE_SUBMITTED,),
    STATE_SUBMITTED: (STATE_REVIEWED, STATE_DRAFT),
    STATE_REVIEWED: (STATE_PUBLISHED,),
    STATE_PUBLISHED: (STATE_ARCHIVED, STATE_PUBLISHED),
    STATE_ARCHIVED: (),
}

# 审核/发布/修改角色
REVIEW_ROLES = (
    middleware.ROLE_ADMIN,
    middleware.ROLE_SYSADMIN,
    middleware.ROLE_COLLEGE_ADMIN,
)
PUBLISH_ROLES = (middleware.ROLE_ADMIN, middleware.ROLE_SYSADMIN)


# ---------------------------------------------------------------------------
# 通用辅助
# ---------------------------------------------------------------------------


def _require_int(value: Any, field: str, *, row_index: Optional[int] = None) -> int:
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
    detail: Dict[str, Any] = {"fields": [{"field": field, "message": "必须为整数"}]}
    if row_index is not None:
        detail["row_index"] = row_index
    raise errors.ApiError("VALIDATION_ERROR", f"字段 {field} 必须为整数", detail=detail)


def _validate_score(value: Any, field: str, row_index: int) -> int:
    """校验单科成绩：必须为 0–100 的整数，否则 GRADE_OUT_OF_RANGE。"""
    if isinstance(value, bool) or not isinstance(value, int):
        raise errors.ApiError(
            "GRADE_OUT_OF_RANGE",
            "成绩必须为 0-100 的整数",
            detail={
                "row_index": row_index,
                "field": field,
                "value": value,
                "reason": "成绩必须为 0-100 的整数",
            },
        )
    if value < 0 or value > 100:
        raise errors.ApiError(
            "GRADE_OUT_OF_RANGE",
            "成绩必须为 0-100 的整数",
            detail={
                "row_index": row_index,
                "field": field,
                "value": value,
                "reason": "成绩超出 0-100 范围",
            },
        )
    return value


def _weight(conn: sqlite3.Connection, key: str, default: str) -> Decimal:
    row = conn.execute("SELECT value FROM config WHERE key = ?", (key,)).fetchone()
    raw = str(row["value"]).strip() if row is not None and row["value"] is not None else default
    try:
        return Decimal(raw)
    except (InvalidOperation, ValueError):
        return Decimal(default)


def _weights(conn: sqlite3.Connection) -> Tuple[Decimal, Decimal]:
    return _weight(conn, "usual_weight", "0.4"), _weight(conn, "final_weight", "0.6")


def _compute_total(conn: sqlite3.Connection, usual_score: Any, final_score: Any) -> Optional[int]:
    if usual_score is None and final_score is None:
        return None
    usual_weight, final_weight = _weights(conn)
    usual_val = Decimal(int(usual_score)) if usual_score is not None else Decimal(0)
    final_val = Decimal(int(final_score)) if final_score is not None else Decimal(0)
    total = usual_val * usual_weight + final_val * final_weight
    rounded = int(total.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    # 配置权重异常时仍保证写入 database CHECK 允许的范围
    if rounded < 0:
        return 0
    if rounded > 100:
        return 100
    return rounded


def _load_class(conn: sqlite3.Connection, class_id: int) -> sqlite3.Row:
    row = conn.execute(
        """
        SELECT cl.class_id, cl.course_id, cl.class_code, cl.term, cl.teacher_id,
               cl.capacity, cl.enrolled, cl.room, cl.max_credit,
               c.course_code, c.course_name, c.credit, c.category,
               c.college_id
        FROM classes cl
        JOIN courses c ON c.course_id = cl.course_id
        WHERE cl.class_id = ?
        """,
        (class_id,),
    ).fetchone()
    if row is None:
        raise errors.ApiError("CLASS_NOT_FOUND", detail={"class_id": class_id})
    return row


def _grade_row(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "student_id": int(row["student_id"]),
        "student_name": row["student_name"],
        "usual_score": row["usual_score"],
        "final_score": row["final_score"],
        "total_score": row["total_score"],
        "state": row["state"],
        "class_id": int(row["class_id"]),
    }


def _fetch_class_grades(conn: sqlite3.Connection, class_id: int) -> List[sqlite3.Row]:
    return conn.execute(
        """
        SELECT g.grade_id, g.student_id, g.class_id, g.usual_score, g.final_score,
               g.total_score, g.state, s.student_no, s.name AS student_name
        FROM grades g
        JOIN students s ON s.student_id = g.student_id
        WHERE g.class_id = ?
        ORDER BY g.grade_id ASC
        """,
        (class_id,),
    ).fetchall()


def _audit_rows(rows: Sequence[sqlite3.Row]) -> List[Dict[str, Any]]:
    """Convert persisted grade rows into a JSON-safe before/after snapshot."""
    return [
        {
            "grade_id": int(row["grade_id"]),
            "student_id": int(row["student_id"]),
            "class_id": int(row["class_id"]),
            "usual_score": row["usual_score"],
            "final_score": row["final_score"],
            "total_score": row["total_score"],
            "state": row["state"],
        }
        for row in rows
    ]


def _state_illegal(
    message: str,
    *,
    class_id: Optional[int] = None,
    student_id: Optional[int] = None,
    current_states: Optional[Sequence[str]] = None,
    allowed: Optional[Sequence[str]] = None,
) -> errors.ApiError:
    detail: Dict[str, Any] = {}
    if class_id is not None:
        detail["class_id"] = class_id
    if student_id is not None:
        detail["student_id"] = student_id
    if current_states is not None:
        detail["current_states"] = sorted(set(current_states))
    if allowed is not None:
        detail["allowed_states"] = list(allowed)
    return errors.ApiError("GRADE_STATE_ILLEGAL", message, detail=detail)


def _require_teacher_for_class(user: Dict[str, Any], cls: sqlite3.Row) -> None:
    if user.get("role") != middleware.ROLE_TEACHER:
        raise errors.ApiError(
            "FORBIDDEN",
            "仅任课教师可录入和提交成绩",
            detail={"required_roles": [middleware.ROLE_TEACHER]},
        )
    middleware.require_data_scope(
        user,
        college_id=int(cls["college_id"]),
        owner_id=int(cls["teacher_id"]),
        write=True,
    )


def _require_reviewer(user: Dict[str, Any], cls: sqlite3.Row, *, write: bool = True) -> None:
    if user.get("role") not in REVIEW_ROLES:
        raise errors.ApiError(
            "FORBIDDEN",
            "仅教务管理员或院系管理员可审核成绩",
            detail={"required_roles": list(REVIEW_ROLES)},
        )
    middleware.require_data_scope(
        user,
        college_id=int(cls["college_id"]),
        owner_id=int(cls["teacher_id"]),
        write=write,
    )


def _require_publisher(user: Dict[str, Any], cls: sqlite3.Row) -> None:
    if user.get("role") not in PUBLISH_ROLES:
        raise errors.ApiError(
            "FORBIDDEN",
            "仅教务管理员可发布成绩",
            detail={"required_roles": list(PUBLISH_ROLES)},
        )
    middleware.require_data_scope(
        user,
        college_id=int(cls["college_id"]),
        owner_id=int(cls["teacher_id"]),
        write=True,
    )


# ---------------------------------------------------------------------------
# 成绩查询
# ---------------------------------------------------------------------------


def list_grades(database: Database, ctx: Dict[str, Any], query: Dict[str, str]) -> Dict[str, Any]:
    """按 class_id 查询成绩列表；按角色与数据范围过滤。"""
    user = ctx.get("user") or {}
    query = query or {}
    raw_class_id = query.get("class_id")
    class_id: Optional[int] = None
    if raw_class_id not in (None, ""):
        class_id = _require_int(raw_class_id, "class_id")

    conn = database.connect()
    try:
        cls: Optional[sqlite3.Row] = None
        if class_id is not None:
            cls = _load_class(conn, class_id)
            middleware.require_data_scope(
                user,
                college_id=int(cls["college_id"]),
                owner_id=int(cls["teacher_id"]),
                write=False,
            )

        role = user.get("role")
        sql = """
            SELECT g.grade_id, g.student_id, g.class_id, g.usual_score, g.final_score,
                   g.total_score, g.state, s.student_no, s.name AS student_name
            FROM grades g
            JOIN students s ON s.student_id = g.student_id
        """
        clauses: List[str] = []
        args: List[Any] = []
        if class_id is not None:
            clauses.append("g.class_id = ?")
            args.append(class_id)
        if role == middleware.ROLE_TEACHER:
            clauses.append("cl.teacher_id = ?")
            args.append(user.get("user_id"))
        elif role == middleware.ROLE_COLLEGE_ADMIN:
            clauses.append("c.college_id = ?")
            args.append(user.get("college_id"))
        elif role == middleware.ROLE_STUDENT:
            clauses.append("s.user_id = ?")
            args.append(user.get("user_id"))
            # 成绩须经教师提交、审核通过并正式发布后学生才可见；归档记录
            # 仍属于已正式发布的成绩，保留供学生查询。
            clauses.append("g.state IN (?, ?)")
            args.extend([STATE_PUBLISHED, STATE_ARCHIVED])
        if role in (middleware.ROLE_TEACHER, middleware.ROLE_COLLEGE_ADMIN, middleware.ROLE_STUDENT):
            sql += """
                JOIN classes cl ON cl.class_id = g.class_id
                JOIN courses c ON c.course_id = cl.course_id
            """
        sql += (" WHERE " + " AND ".join(clauses)) if clauses else ""
        sql += " ORDER BY g.grade_id ASC"
        rows = conn.execute(sql, tuple(args)).fetchall()
        items = [_grade_row(row) for row in rows]
        result: Dict[str, Any] = {"items": items, "total": len(items)}
        if cls is not None:
            result["class_id"] = int(cls["class_id"])
            result["class_code"] = cls["class_code"]
            result["course_code"] = cls["course_code"]
            result["course_name"] = cls["course_name"]
            result["state"] = rows[0]["state"] if len(rows) == 1 else _aggregate_state(rows)
        return result
    finally:
        conn.close()


def _aggregate_state(rows: Sequence[sqlite3.Row]) -> Optional[str]:
    if not rows:
        return STATE_NOT_ENTERED
    states = {row["state"] for row in rows}
    if len(states) == 1:
        return next(iter(states))
    return None


# ---------------------------------------------------------------------------
# 草稿
# ---------------------------------------------------------------------------


def save_draft(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """保存成绩草稿：先整体校验（不允许部分保存），再在同一事务内写入。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    items = body.get("items")
    if not isinstance(items, list) or len(items) == 0:
        raise errors.ApiError(
            "VALIDATION_ERROR",
            "items 必须为非空数组",
            detail={"fields": [{"field": "items", "message": "必须为非空数组"}]},
        )

    # 1) 全量预校验：任意一行不合法即整体拒绝，不写库
    parsed: List[Dict[str, int]] = []
    seen_students = set()
    for index, raw_item in enumerate(items):
        if not isinstance(raw_item, dict):
            raise errors.ApiError(
                "VALIDATION_ERROR",
                f"第 {index + 1} 行成绩项必须为对象",
                detail={"row_index": index, "fields": [{"field": "items", "message": "必须为对象"}]},
            )
        student_id = _require_int(raw_item.get("student_id"), "student_id", row_index=index)
        if student_id in seen_students:
            raise errors.ApiError(
                "VALIDATION_ERROR",
                f"第 {index + 1} 行学生重复",
                detail={"row_index": index, "fields": [{"field": "student_id", "message": "学生重复"}]},
            )
        seen_students.add(student_id)
        usual_score = _validate_score(raw_item.get("usual_score"), "usual_score", index)
        final_score = _validate_score(raw_item.get("final_score"), "final_score", index)
        parsed.append(
            {
                "row_index": index,
                "student_id": student_id,
                "usual_score": usual_score,
                "final_score": final_score,
            }
        )

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cls = _load_class(conn, class_id)
            _require_teacher_for_class(user, cls)
            before_rows = _audit_rows(_fetch_class_grades(conn, class_id))

            # 2) 事务内校验学生存在、状态允许并写入
            results: List[Dict[str, Any]] = []
            for item in parsed:
                index = item["row_index"]
                student_id = item["student_id"]
                student = conn.execute(
                    "SELECT student_id FROM students WHERE student_id = ?",
                    (student_id,),
                ).fetchone()
                if student is None:
                    raise errors.ApiError(
                        "VALIDATION_ERROR",
                        f"第 {index + 1} 行学生不存在",
                        detail={
                            "row_index": index,
                            "fields": [{"field": "student_id", "message": "学生不存在"}],
                        },
                    )

                total_score = _compute_total(conn, item["usual_score"], item["final_score"])
                existing = conn.execute(
                    "SELECT grade_id, state FROM grades WHERE student_id = ? AND class_id = ?",
                    (student_id, class_id),
                ).fetchone()
                if existing is not None:
                    if existing["state"] not in (STATE_NOT_ENTERED, STATE_DRAFT):
                        raise _state_illegal(
                            "当前成绩状态不允许保存草稿",
                            class_id=class_id,
                            student_id=student_id,
                            current_states=[existing["state"]],
                            allowed=[STATE_NOT_ENTERED, STATE_DRAFT],
                        )
                    grade_id = int(existing["grade_id"])
                    conn.execute(
                        """
                        UPDATE grades
                        SET usual_score = ?, final_score = ?, total_score = ?, state = ?
                        WHERE grade_id = ?
                        """,
                        (item["usual_score"], item["final_score"], total_score, STATE_DRAFT, grade_id),
                    )
                else:
                    cursor = conn.execute(
                        """
                        INSERT INTO grades (student_id, class_id, usual_score, final_score, total_score, state)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (
                            student_id,
                            class_id,
                            item["usual_score"],
                            item["final_score"],
                            total_score,
                            STATE_DRAFT,
                        ),
                    )
                    grade_id = int(cursor.lastrowid)
                results.append(
                    {
                        "grade_id": grade_id,
                        "class_id": class_id,
                        "student_id": student_id,
                        "usual_score": item["usual_score"],
                        "final_score": item["final_score"],
                        "total_score": total_score,
                        "state": STATE_DRAFT,
                    }
                )
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="grade",
                object_id=class_id,
                before_value={"class_id": class_id, "rows": before_rows},
                after_value={"class_id": class_id, "state": STATE_DRAFT, "rows": results},
                reason="保存成绩草稿",
            )
            return {
                "success": True,
                "class_id": class_id,
                "state": STATE_DRAFT,
                "count": len(results),
                "items": results,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 提交
# ---------------------------------------------------------------------------


def submit(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """教师提交成绩草稿：DRAFT -> SUBMITTED。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cls = _load_class(conn, class_id)
            _require_teacher_for_class(user, cls)
            rows = _fetch_class_grades(conn, class_id)
            if not rows:
                raise _state_illegal(
                    "该教学班尚无成绩记录，无法提交",
                    class_id=class_id,
                    current_states=[],
                    allowed=[STATE_DRAFT],
                )
            illegal = [row for row in rows if row["state"] != STATE_DRAFT]
            if illegal:
                raise _state_illegal(
                    "存在非草稿状态的成绩，无法提交审核",
                    class_id=class_id,
                    current_states=[row["state"] for row in illegal],
                    allowed=[STATE_DRAFT],
                )
            before_rows = _audit_rows(rows)
            conn.execute(
                "UPDATE grades SET state = ? WHERE class_id = ? AND state = ?",
                (STATE_SUBMITTED, class_id, STATE_DRAFT),
            )
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="grade",
                object_id=class_id,
                before_value={"class_id": class_id, "state": STATE_DRAFT, "rows": before_rows},
                after_value={
                    "class_id": class_id,
                    "state": STATE_SUBMITTED,
                    "rows": [dict(row, state=STATE_SUBMITTED) for row in before_rows],
                },
                reason="提交成绩审核",
            )
            return {
                "success": True,
                "class_id": class_id,
                "state": STATE_SUBMITTED,
                "count": len(rows),
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 审核
# ---------------------------------------------------------------------------


def review(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """审核成绩：approve: SUBMITTED -> REVIEWED；reject: SUBMITTED -> DRAFT。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    action = body.get("action")
    if action not in ("approve", "reject"):
        raise errors.ApiError(
            "VALIDATION_ERROR",
            "action 必须为 approve 或 reject",
            detail={"fields": [{"field": "action", "message": "必须为 approve 或 reject"}]},
        )
    raw_comment = body.get("comment")
    comment = raw_comment.strip() if isinstance(raw_comment, str) else ""
    if action == "reject" and not comment:
        raise errors.ApiError(
            "VALIDATION_ERROR",
            "审核退回必须填写 comment",
            detail={"fields": [{"field": "comment", "message": "退回原因不能为空"}]},
        )

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cls = _load_class(conn, class_id)
            _require_reviewer(user, cls, write=True)
            rows = _fetch_class_grades(conn, class_id)
            submitted = [row for row in rows if row["state"] == STATE_SUBMITTED]
            if not submitted:
                raise _state_illegal(
                    "当前没有待审核的成绩",
                    class_id=class_id,
                    current_states=[row["state"] for row in rows],
                    allowed=[STATE_SUBMITTED],
                )
            next_state = STATE_REVIEWED if action == "approve" else STATE_DRAFT
            conn.execute(
                "UPDATE grades SET state = ? WHERE class_id = ? AND state = ?",
                (next_state, class_id, STATE_SUBMITTED),
            )
            before_rows = _audit_rows(rows)
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="grade",
                object_id=class_id,
                before_value={
                    "class_id": class_id,
                    "state": STATE_SUBMITTED,
                    "rows": before_rows,
                    "action": action,
                },
                after_value={
                    "class_id": class_id,
                    "state": next_state,
                    "rows": [dict(row, state=next_state) for row in before_rows],
                    "action": action,
                    "comment": comment,
                },
                reason=comment or ("审核通过成绩" if action == "approve" else "审核退回成绩"),
            )
            return {
                "success": True,
                "class_id": class_id,
                "action": action,
                "state": next_state,
                "count": len(submitted),
                "comment": comment,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 发布
# ---------------------------------------------------------------------------


def publish(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """发布成绩：REVIEWED -> PUBLISHED，与审计记录同事务。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")
    raw_reason = body.get("reason")
    reason = raw_reason.strip() if isinstance(raw_reason, str) and raw_reason.strip() else "成绩发布"

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cls = _load_class(conn, class_id)
            _require_publisher(user, cls)
            rows = _fetch_class_grades(conn, class_id)
            reviewed = [row for row in rows if row["state"] == STATE_REVIEWED]
            if not reviewed:
                raise _state_illegal(
                    "当前没有已审核通过的成绩，无法发布",
                    class_id=class_id,
                    current_states=[row["state"] for row in rows],
                    allowed=[STATE_REVIEWED],
                )
            conn.execute(
                "UPDATE grades SET state = ? WHERE class_id = ? AND state = ?",
                (STATE_PUBLISHED, class_id, STATE_REVIEWED),
            )
            before_rows = [
                {
                    "grade_id": int(row["grade_id"]),
                    "student_id": int(row["student_id"]),
                    "usual_score": row["usual_score"],
                    "final_score": row["final_score"],
                    "total_score": row["total_score"],
                    "state": row["state"],
                }
                for row in reviewed
            ]
            after_rows = [dict(item, state=STATE_PUBLISHED) for item in before_rows]
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="grade",
                object_id=class_id,
                before_value={"class_id": class_id, "state": STATE_REVIEWED, "rows": before_rows},
                after_value={"class_id": class_id, "state": STATE_PUBLISHED, "rows": after_rows},
                reason=reason,
            )
            return {
                "success": True,
                "class_id": class_id,
                "state": STATE_PUBLISHED,
                "count": len(reviewed),
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 已发布成绩修改
# ---------------------------------------------------------------------------


def amend(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """修改已发布成绩：必须 confirm=true 且有 reason；写审计并与业务同事务。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    role = user.get("role")

    # 校领导等只读角色一律 403，先于确认校验
    if role == middleware.ROLE_LEADER:
        raise errors.ApiError("FORBIDDEN", "校领导账号为全校只读，不能执行写操作")
    if role not in (
        middleware.ROLE_ADMIN,
        middleware.ROLE_SYSADMIN,
        middleware.ROLE_COLLEGE_ADMIN,
        middleware.ROLE_TEACHER,
    ):
        raise errors.ApiError("FORBIDDEN", "仅教务管理员可修改已发布成绩")

    # 已发布修改的二次确认与原因校验：缺任一返回 AMEND_CONFIRM_REQUIRED
    raw_reason = body.get("reason")
    reason = raw_reason.strip() if isinstance(raw_reason, str) else ""
    confirm = body.get("confirm")
    if confirm is not True or not reason:
        raise errors.ApiError(
            "AMEND_CONFIRM_REQUIRED",
            detail={"confirm_required": True, "reason_required": True},
        )

    # 教师不得修改已审核/已发布成绩（校验顺序满足缺失确认场景先返回 400）
    if role not in (
        middleware.ROLE_ADMIN,
        middleware.ROLE_SYSADMIN,
        middleware.ROLE_COLLEGE_ADMIN,
    ):
        raise errors.ApiError(
            "FORBIDDEN",
            "教师无权修改已发布成绩",
            detail={"required_roles": list(REVIEW_ROLES)},
        )

    student_id = _require_int(body.get("student_id"), "student_id")
    final_score = _validate_score(body.get("final_score"), "final_score", 0)
    usual_score_input: Optional[int] = None
    if body.get("usual_score") is not None:
        usual_score_input = _validate_score(body.get("usual_score"), "usual_score", 0)
    class_id: Optional[int] = None
    if body.get("class_id") not in (None, ""):
        class_id = _require_int(body.get("class_id"), "class_id")

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            student = conn.execute(
                "SELECT student_id, student_no, name FROM students WHERE student_id = ?",
                (student_id,),
            ).fetchone()
            if student is None:
                raise errors.ApiError(
                    "VALIDATION_ERROR",
                    "学生不存在",
                    detail={"fields": [{"field": "student_id", "message": "学生不存在"}]},
                )

            sql = """
                SELECT g.grade_id, g.student_id, g.class_id, g.usual_score, g.final_score,
                       g.total_score, g.state, cl.teacher_id, c.college_id
                FROM grades g
                JOIN classes cl ON cl.class_id = g.class_id
                JOIN courses c ON c.course_id = cl.course_id
                WHERE g.student_id = ? AND g.state = ?
            """
            args: List[Any] = [student_id, STATE_PUBLISHED]
            if class_id is not None:
                sql += " AND g.class_id = ?"
                args.append(class_id)
            sql += " ORDER BY g.grade_id ASC"
            targets = conn.execute(sql, tuple(args)).fetchall()
            if not targets:
                raise _state_illegal(
                    "仅已发布成绩允许修改",
                    class_id=class_id,
                    student_id=student_id,
                    current_states=[],
                    allowed=[STATE_PUBLISHED],
                )

            # 数据范围校验（院系管理员只能修改本院系成绩）
            for target in targets:
                middleware.require_data_scope(
                    user,
                    college_id=int(target["college_id"]),
                    owner_id=int(target["teacher_id"]),
                    write=True,
                )

            updated_rows: List[Dict[str, Any]] = []
            for target in targets:
                grade_id = int(target["grade_id"])
                before_usual = target["usual_score"]
                before_final = target["final_score"]
                before_total = target["total_score"]
                new_usual = usual_score_input if usual_score_input is not None else before_usual
                new_total = _compute_total(conn, new_usual, final_score)
                conn.execute(
                    """
                    UPDATE grades
                    SET usual_score = ?, final_score = ?, total_score = ?, state = ?
                    WHERE grade_id = ?
                    """,
                    (new_usual, final_score, new_total, STATE_PUBLISHED, grade_id),
                )
                before_value = {
                    "student_id": student_id,
                    "student_no": student["student_no"],
                    "class_id": int(target["class_id"]),
                    "usual_score": before_usual,
                    "final_score": before_final,
                    "total_score": before_total,
                    "state": STATE_PUBLISHED,
                }
                after_value = {
                    "student_id": student_id,
                    "student_no": student["student_no"],
                    "class_id": int(target["class_id"]),
                    "usual_score": new_usual,
                    "final_score": final_score,
                    "total_score": new_total,
                    "state": STATE_PUBLISHED,
                }
                audit_service.write_audit(
                    conn,
                    actor=user,
                    ip=ctx.get("ip", ""),
                    trace_id=ctx.get("trace_id", ""),
                    object_type="grade",
                    object_id=grade_id,
                    before_value=before_value,
                    after_value=after_value,
                    reason=reason,
                )
                updated_rows.append(
                    {
                        "grade_id": grade_id,
                        "student_id": student_id,
                        "class_id": int(target["class_id"]),
                        "usual_score": new_usual,
                        "final_score": final_score,
                        "total_score": new_total,
                        "state": STATE_PUBLISHED,
                    }
                )
            return {
                "success": True,
                "student_id": student_id,
                "final_score": final_score,
                "reason": reason,
                "updated": len(updated_rows),
                "items": updated_rows,
            }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# 归档
# ---------------------------------------------------------------------------


def archive(database: Database, ctx: Dict[str, Any], payload: Any) -> Dict[str, Any]:
    """归档已发布成绩：PUBLISHED -> ARCHIVED。"""
    body = payload if isinstance(payload, dict) else {}
    user = ctx.get("user") or {}
    class_id = _require_int(body.get("class_id"), "class_id")

    conn = database.connect()
    try:
        with db_module.transaction(conn):
            cls = _load_class(conn, class_id)
            _require_publisher(user, cls)
            rows = _fetch_class_grades(conn, class_id)
            published = [row for row in rows if row["state"] == STATE_PUBLISHED]
            if not published:
                raise _state_illegal(
                    "仅已发布成绩可归档",
                    class_id=class_id,
                    current_states=[row["state"] for row in rows],
                    allowed=[STATE_PUBLISHED],
                )
            before_rows = _audit_rows(published)
            conn.execute(
                "UPDATE grades SET state = ? WHERE class_id = ? AND state = ?",
                (STATE_ARCHIVED, class_id, STATE_PUBLISHED),
            )
            audit_service.write_audit(
                conn,
                actor=user,
                ip=ctx.get("ip", ""),
                trace_id=ctx.get("trace_id", ""),
                object_type="grade",
                object_id=class_id,
                before_value={"class_id": class_id, "state": STATE_PUBLISHED, "rows": before_rows},
                after_value={
                    "class_id": class_id,
                    "state": STATE_ARCHIVED,
                    "rows": [dict(row, state=STATE_ARCHIVED) for row in before_rows],
                },
                reason="成绩归档",
            )
            return {
                "success": True,
                "class_id": class_id,
                "state": STATE_ARCHIVED,
                "count": len(published),
            }
    finally:
        conn.close()
