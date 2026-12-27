"""路由注册、匹配、鉴权中间件接入与统一响应封装。"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Pattern, Sequence, Tuple

from backend import errors, middleware, seed
from backend.db import Database
from backend.services import (
    academic_service,
    audit_service,
    auth_service,
    campus_service,
    enroll_service,
    grade_service,
    testdata_service,
    timetable_service,
)

JSON_CONTENT_TYPE = "application/json; charset=utf-8"

Handler = Callable[["Request"], Any]


@dataclass
class Request:
    method: str
    path: str
    query: Dict[str, str]
    headers: Dict[str, str]
    body: Any
    db: Database
    trace_id: str
    ip: str
    params: Dict[str, str] = field(default_factory=dict)
    user: Optional[Dict[str, Any]] = None
    token: Optional[str] = None


@dataclass
class Response:
    status: int = 200
    body: Any = None
    content_type: str = JSON_CONTENT_TYPE


@dataclass
class Route:
    method: str
    pattern: Pattern[str]
    handler: Handler
    public: bool = False
    roles: Optional[Sequence[str]] = None


class Router:
    """轻量路由表；统一执行鉴权与角色校验。"""

    def __init__(self) -> None:
        self.routes: List[Route] = []

    @staticmethod
    def _compile(path_pattern: str) -> Pattern[str]:
        # /api/classes/{class_id} -> ^/api/classes/(?P<class_id>[^/]+)$
        def repl(match: re.Match[str]) -> str:
            name = match.group(1)
            return f"(?P<{name}>[^/]+)"

        pattern = re.sub(r"\{([A-Za-z_][A-Za-z0-9_]*)\}", repl, path_pattern)
        return re.compile("^" + pattern + "$")

    def add(
        self,
        method: str,
        path_pattern: str,
        handler: Handler,
        public: bool = False,
        roles: Optional[Sequence[str]] = None,
    ) -> None:
        self.routes.append(
            Route(
                method=method.upper(),
                pattern=self._compile(path_pattern),
                handler=handler,
                public=public,
                roles=tuple(roles) if roles is not None else None,
            )
        )

    def dispatch(self, request: Request) -> Response:
        path = request.path or "/"
        if len(path) > 1 and path.endswith("/"):
            path = path.rstrip("/")
        matched_path = False
        for route in self.routes:
            match = route.pattern.match(path)
            if not match:
                continue
            matched_path = True
            if route.method != request.method.upper():
                continue
            request.params.update({k: v for k, v in match.groupdict().items()})
            if not route.public:
                user, token = middleware.authenticate(request.db, request.headers)
                request.user = user
                request.token = token
                middleware.require_roles(user, route.roles)
            result = route.handler(request)
            return self._normalize(result)
        if matched_path:
            raise errors.ApiError("METHOD_NOT_ALLOWED")
        raise errors.ApiError("NOT_FOUND")

    @staticmethod
    def _normalize(result: Any) -> Response:
        if isinstance(result, Response):
            return result
        if isinstance(result, tuple) and len(result) == 2 and isinstance(result[0], int):
            return Response(status=result[0], body=result[1])
        if result is None:
            return Response(status=200, body={"success": True})
        return Response(status=200, body=result)


# ---------- 处理器 ----------


def _health(request: Request) -> Dict[str, Any]:
    conn = request.db.connect()
    try:
        meta = seed.read_seed_meta(conn)
    finally:
        conn.close()
    return {
        "status": "ok",
        "db": request.db.path,
        "seed_time": meta["initialized_at"],
        "seed_version": meta["seed_version"],
    }


def _login(request: Request) -> Dict[str, Any]:
    body = request.body if isinstance(request.body, dict) else {}
    return auth_service.login(request.db, body.get("username"), body.get("password"))


def _me(request: Request) -> Dict[str, Any]:
    assert request.user is not None
    return auth_service.me(request.user)


def _logout(request: Request) -> Dict[str, Any]:
    assert request.token is not None
    return auth_service.logout(request.db, request.token)


def _demo_accounts(request: Request) -> Dict[str, Any]:
    return auth_service.demo_accounts()


def _testdata_status(request: Request) -> Dict[str, Any]:
    return testdata_service.status(request.db)


def _testdata_init(request: Request) -> Dict[str, Any]:
    return testdata_service.init(request.db)


def _testdata_reset(request: Request) -> Dict[str, Any]:
    return testdata_service.reset(request.db)


def _ctx(request: Request) -> Dict[str, Any]:
    return {
        "user": request.user or {},
        "headers": request.headers,
        "ip": request.ip,
        "trace_id": request.trace_id,
    }


def _courses(request: Request) -> Dict[str, Any]:
    return enroll_service.list_courses(request.db, _ctx(request), request.query)


def _enroll(request: Request) -> Dict[str, Any]:
    user = request.user or {}
    wait_seconds = middleware.enroll_rate_limiter.check(f"enroll:{user.get('user_id')}")
    if wait_seconds is not None:
        raise errors.ApiError(
            "RATE_LIMITED",
            "选课请求过于频繁，请稍后重试",
            detail={"retry_after": wait_seconds},
        )
    return enroll_service.enroll(request.db, _ctx(request), request.body)


def _drop(request: Request) -> Dict[str, Any]:
    return enroll_service.drop(request.db, _ctx(request), request.body)


def _waitlist(request: Request) -> Dict[str, Any]:
    return enroll_service.join_waitlist(request.db, _ctx(request), request.body)


def _enrollments_mine(request: Request) -> Dict[str, Any]:
    return enroll_service.my_enrollments(request.db, _ctx(request))


def _timetable_mine(request: Request) -> Dict[str, Any]:
    return timetable_service.my_timetable(request.db, _ctx(request), request.query)


def _timetable_export(request: Request) -> Response:
    content = timetable_service.export_csv(request.db, _ctx(request), request.query)
    return Response(status=200, body=content, content_type="text/csv; charset=utf-8")


def _audit_query(request: Request) -> Dict[str, Any]:
    return audit_service.query(request.db, request.query)


def _grades_list(request: Request) -> Dict[str, Any]:
    return grade_service.list_grades(request.db, _ctx(request), request.query)


def _grades_draft(request: Request) -> Dict[str, Any]:
    return grade_service.save_draft(request.db, _ctx(request), request.body)


def _grades_submit(request: Request) -> Dict[str, Any]:
    return grade_service.submit(request.db, _ctx(request), request.body)


def _grades_review(request: Request) -> Dict[str, Any]:
    return grade_service.review(request.db, _ctx(request), request.body)


def _grades_publish(request: Request) -> Dict[str, Any]:
    return grade_service.publish(request.db, _ctx(request), request.body)


def _grades_amend(request: Request) -> Dict[str, Any]:
    return grade_service.amend(request.db, _ctx(request), request.body)


def _grades_archive(request: Request) -> Dict[str, Any]:
    return grade_service.archive(request.db, _ctx(request), request.body)


def _param_int(request: Request, key: str) -> int:
    try:
        return int(request.params[key])
    except (KeyError, ValueError):
        raise errors.ApiError("VALIDATION_ERROR", "资源编号必须为整数")


def _academic_get(request: Request) -> Any:
    user = request.user or {}
    q = request.query
    if request.path == "/api/academic/meta":
        return academic_service.meta(request.db)
    if request.path == "/api/students":
        return academic_service.list_students(request.db, user, q)
    if request.path == "/api/catalog/courses":
        return academic_service.list_catalog(request.db, q)
    if request.path == "/api/classrooms":
        return academic_service.list_classrooms(request.db)
    if request.path == "/api/textbooks":
        return academic_service.list_textbooks(request.db, q)
    if request.path == "/api/teaching/classes":
        return campus_service.list_classes(request.db, user, q)
    if request.path == "/api/schedules":
        return campus_service.list_schedules(request.db, user, q)
    if request.path == "/api/exams":
        return campus_service.list_exams(request.db, user, q)
    if request.path == "/api/announcements":
        return campus_service.list_announcements(request.db, user, q)
    if request.path == "/api/evaluations":
        return campus_service.list_evaluations(request.db, user)
    if request.path == "/api/programs/requirements":
        return campus_service.get_requirements(request.db, user, q)
    if request.path == "/api/teacher/workbench":
        return campus_service.teacher_workbench(request.db, user)
    if request.path == "/api/admin/workbench":
        return campus_service.admin_workbench(request.db, user)
    raise errors.ApiError("NOT_FOUND")


def _academic_write(request: Request) -> Any:
    body = request.body if isinstance(request.body, dict) else {}
    path, method = request.path, request.method
    if path == "/api/students":
        return academic_service.save_student(request.db, _ctx(request), body)
    if path.startswith("/api/students/"):
        return academic_service.save_student(request.db, _ctx(request), body, _param_int(request, "student_id"))
    if path == "/api/catalog/courses":
        return academic_service.save_course(request.db, _ctx(request), body)
    if path.startswith("/api/catalog/courses/"):
        return academic_service.save_course(request.db, _ctx(request), body, _param_int(request, "course_id"))
    if path == "/api/classrooms":
        return academic_service.save_classroom(request.db, _ctx(request), body)
    if path.startswith("/api/classrooms/"):
        return academic_service.save_classroom(request.db, _ctx(request), body, _param_int(request, "room_id"))
    if path == "/api/textbooks":
        return academic_service.save_textbook(request.db, _ctx(request), body)
    if path.startswith("/api/textbooks/"):
        return academic_service.save_textbook(request.db, _ctx(request), body, _param_int(request, "textbook_id"))
    if path == "/api/teaching/classes":
        return campus_service.save_class(request.db, _ctx(request), body)
    if path.startswith("/api/teaching/classes/"):
        return campus_service.save_class(request.db, _ctx(request), body, _param_int(request, "class_id"))
    if path == "/api/schedules":
        return campus_service.save_schedule(request.db, _ctx(request), body)
    if path == "/api/exams":
        return campus_service.save_exam(request.db, _ctx(request), body)
    if path.startswith("/api/exams/"):
        return campus_service.save_exam(request.db, _ctx(request), body, _param_int(request, "exam_id"))
    if path == "/api/announcements":
        return campus_service.save_announcement(request.db, _ctx(request), body)
    if path.startswith("/api/announcements/"):
        return campus_service.save_announcement(request.db, _ctx(request), body, _param_int(request, "announcement_id"))
    if path == "/api/evaluations":
        return campus_service.submit_evaluation(request.db, _ctx(request), body)
    if path == "/api/programs/requirements":
        return campus_service.save_requirement(request.db, _ctx(request), body)
    raise errors.ApiError("NOT_FOUND")


def create_router() -> Router:
    router = Router()

    # 健康检查与认证
    router.add("GET", "/health", _health, public=True)
    router.add("POST", "/api/auth/login", _login, public=True)
    router.add("GET", "/api/auth/demo-accounts", _demo_accounts, public=True)
    router.add("GET", "/api/auth/me", _me)
    router.add("POST", "/api/auth/logout", _logout)

    # 测试数据管理
    router.add("GET", "/api/testdata/status", _testdata_status)
    router.add(
        "POST",
        "/api/testdata/init",
        _testdata_init,
        roles=middleware.TESTDATA_ADMIN_ROLES,
    )
    router.add(
        "POST",
        "/api/testdata/reset",
        _testdata_reset,
        roles=middleware.TESTDATA_ADMIN_ROLES,
    )

    # 选课与课程
    router.add("GET", "/api/courses", _courses)
    router.add("POST", "/api/enroll", _enroll, roles=(middleware.ROLE_STUDENT,))
    router.add("POST", "/api/drop", _drop, roles=(middleware.ROLE_STUDENT,))
    router.add("POST", "/api/waitlist", _waitlist, roles=(middleware.ROLE_STUDENT,))
    router.add(
        "GET",
        "/api/enrollments/mine",
        _enrollments_mine,
        roles=(middleware.ROLE_STUDENT,),
    )

    # 课表
    router.add("GET", "/api/timetable/mine", _timetable_mine)
    router.add("GET", "/api/timetable/export", _timetable_export)

    # 成绩：查询与状态机
    router.add("GET", "/api/grades", _grades_list)
    router.add(
        "POST",
        "/api/grades/draft",
        _grades_draft,
        roles=(middleware.ROLE_TEACHER,),
    )
    router.add(
        "POST",
        "/api/grades/submit",
        _grades_submit,
        roles=(middleware.ROLE_TEACHER,),
    )
    router.add(
        "POST",
        "/api/grades/review",
        _grades_review,
        roles=grade_service.REVIEW_ROLES,
    )
    router.add(
        "POST",
        "/api/grades/publish",
        _grades_publish,
        roles=grade_service.PUBLISH_ROLES,
    )
    # 已发布修改：角色/确认顺序由服务层处理（缺失 confirm/reason 统一 400）
    router.add("POST", "/api/grades/amend", _grades_amend)
    router.add(
        "POST",
        "/api/grades/archive",
        _grades_archive,
        roles=grade_service.PUBLISH_ROLES,
    )

    # 审计查询（仅教务管理员与系统管理员）
    router.add("GET", "/api/audit", _audit_query, roles=middleware.AUDIT_READ_ROLES)

    # 教务扩展：学籍、课程库、教学运行、评教与质量监测
    for path in ("/api/academic/meta", "/api/students", "/api/catalog/courses", "/api/classrooms", "/api/textbooks",
                 "/api/teaching/classes", "/api/schedules", "/api/exams", "/api/announcements", "/api/evaluations",
                 "/api/programs/requirements", "/api/teacher/workbench", "/api/admin/workbench"):
        router.add("GET", path, _academic_get,
                   roles=((middleware.ROLE_TEACHER,) if path == "/api/teacher/workbench" else
                          (middleware.ROLE_ADMIN, middleware.ROLE_SYSADMIN, middleware.ROLE_COLLEGE_ADMIN, middleware.ROLE_LEADER) if path == "/api/admin/workbench" else None))
    staff = (middleware.ROLE_ADMIN, middleware.ROLE_SYSADMIN)
    academic_staff = staff + (middleware.ROLE_COLLEGE_ADMIN,)
    for method, path, roles in (
        ("POST", "/api/students", academic_staff), ("PUT", "/api/students/{student_id}", academic_staff),
        ("POST", "/api/catalog/courses", academic_staff), ("PUT", "/api/catalog/courses/{course_id}", academic_staff),
        ("POST", "/api/classrooms", staff), ("PUT", "/api/classrooms/{room_id}", staff),
        ("POST", "/api/textbooks", staff), ("PUT", "/api/textbooks/{textbook_id}", staff),
        ("POST", "/api/teaching/classes", staff), ("PUT", "/api/teaching/classes/{class_id}", staff),
        ("POST", "/api/schedules", staff), ("POST", "/api/exams", staff), ("PUT", "/api/exams/{exam_id}", staff),
        ("POST", "/api/announcements", academic_staff), ("PUT", "/api/announcements/{announcement_id}", academic_staff),
        ("POST", "/api/evaluations", (middleware.ROLE_STUDENT,)),
        ("POST", "/api/programs/requirements", staff),
    ):
        router.add(method, path, _academic_write, roles=roles)

    return router
