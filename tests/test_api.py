"""交付版接口与静态资源验收测试（仅标准库）。

运行：
    python -X utf8 -B -m unittest discover -s tests -v

每个用例启动独立临时 SQLite 数据库与临时端口，不依赖 8877 演示实例。
重点覆盖：认证与角色边界、学生成绩可见性、成绩全状态机、选课规则与候补递补、
课表 CSV、审计留痕、测试数据重置、并发幂等及前端脚本语法。
"""

from __future__ import annotations

import concurrent.futures
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "backend" / "app.py"
PASSWORD = "Demo@123"


class BackendServer:
    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self.port = 0
        self.proc: Optional[subprocess.Popen[bytes]] = None

    def start(self) -> str:
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1")
        init = subprocess.run(
            [sys.executable, "-B", "-X", "utf8", str(APP), "--init", "--db", self.db_path],
            cwd=str(ROOT), env=env, capture_output=True, text=True, timeout=20,
        )
        if init.returncode != 0:
            raise AssertionError(f"初始化失败 rc={init.returncode}: {init.stderr} {init.stdout}")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = int(sock.getsockname()[1])
        self.proc = subprocess.Popen(
            [sys.executable, "-B", "-X", "utf8", str(APP), "--host", "127.0.0.1",
             "--port", str(self.port), "--db", self.db_path],
            cwd=str(ROOT), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        base = f"http://127.0.0.1:{self.port}"
        deadline = time.time() + 12
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(base + "/health", timeout=0.5) as resp:
                    if resp.status == 200:
                        return base
            except Exception:
                if self.proc.poll() is not None:
                    raise AssertionError("交付服务进程提前退出")
                time.sleep(0.05)
        self.stop()
        raise AssertionError("交付服务在 12 秒内未就绪")

    def stop(self) -> None:
        if self.proc is None:
            return
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=5)
        self.proc = None


class ApiTestBase(unittest.TestCase):
    server: BackendServer

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmpdir = tempfile.mkdtemp(prefix="se-delivery-test-")
        cls.server = BackendServer(os.path.join(cls.tmpdir, "delivery.db"))
        cls.base = cls.server.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.stop()
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def setUp(self) -> None:
        self.admin = self.login("admin_wangwu")
        status, body = self.api("POST", "/api/testdata/reset", self.admin)
        self.assertEqual(status, 200, body)

    def call(self, method: str, path: str, token: Optional[str] = None,
             body: Any = None, headers: Optional[Dict[str, str]] = None) -> Tuple[int, Any]:
        req_headers = {"Content-Type": "application/json"}
        if token:
            req_headers["Authorization"] = "Bearer " + token
        if headers:
            req_headers.update(headers)
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw, status = resp.read(), resp.status
        except urllib.error.HTTPError as exc:
            raw, status = exc.read(), exc.code
        text = raw.decode("utf-8")
        try:
            return status, json.loads(text)
        except ValueError:
            return status, text

    def api(self, method: str, path: str, token: Optional[str] = None,
            body: Any = None, headers: Optional[Dict[str, str]] = None) -> Tuple[int, Any]:
        return self.call(method, path, token, body, headers)

    def login(self, username: str, password: str = PASSWORD) -> str:
        status, body = self.call("POST", "/api/auth/login", body={"username": username, "password": password})
        self.assertEqual(status, 200, body)
        return str(body["token"])

    def grades(self, token: str, class_id: int) -> Dict[str, Any]:
        status, body = self.api("GET", f"/api/grades?class_id={class_id}", token)
        self.assertEqual(status, 200, body)
        return body


class AuthAndScopeTests(ApiTestBase):
    def test_health_login_logout_and_error_envelope(self) -> None:
        status, health = self.api("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "ok")
        status, bad = self.api("POST", "/api/auth/login", body={"username": "student_zhangsan", "password": "wrong"})
        self.assertEqual((status, bad["code"]), (401, "AUTH_BAD_PASSWORD"))
        self.assertIn("trace_id", bad)
        token = self.login("student_zhangsan")
        status, me = self.api("GET", "/api/auth/me", token)
        self.assertEqual(status, 200)
        self.assertEqual((me["role"], me["username"]), ("student", "student_zhangsan"))
        status, _ = self.api("POST", "/api/auth/logout", token)
        self.assertEqual(status, 200)
        status, expired = self.api("GET", "/api/auth/me", token)
        self.assertEqual((status, expired["code"]), (401, "AUTH_TOKEN_INVALID"))
        status, _ = self.api("GET", "/api/auth/me")
        self.assertEqual(status, 401)

    def test_write_endpoints_enforce_role_boundaries(self) -> None:
        student = self.login("student_zhangsan")
        teacher = self.login("teacher_lisi")
        leader = self.login("leader_chen")
        college = self.login("college_admin_math")
        cases = [
            ("POST", "/api/enroll", teacher, {"class_id": 7}),
            ("POST", "/api/grades/draft", student, {"class_id": 5, "items": []}),
            ("POST", "/api/grades/submit", college, {"class_id": 5}),
            ("POST", "/api/grades/review", teacher, {"class_id": 5, "action": "approve"}),
            ("POST", "/api/grades/publish", leader, {"class_id": 5}),
            ("POST", "/api/testdata/reset", student, None),
            ("POST", "/api/announcements", leader, {"title": "不应写入", "content": "只读"}),
            ("POST", "/api/classrooms", college, {"name": "不应写入"}),
            ("GET", "/api/audit", teacher, None),
            ("GET", "/api/audit", student, None),
            ("GET", "/api/admin/workbench", teacher, None),
            ("GET", "/api/teacher/workbench", student, None),
        ]
        for method, path, token, payload in cases:
            with self.subTest(path=path, role=token[:0]):
                status, body = self.api(method, path, token, payload)
                self.assertEqual(status, 403, body)
                self.assertEqual(body["code"], "FORBIDDEN")
        self.assertEqual(self.api("GET", "/api/audit", self.admin)[0], 200)
        sysadmin = self.login("sysadmin")
        self.assertEqual(self.api("GET", "/api/audit", sysadmin)[0], 200)

    def test_academic_modules_return_nonempty_seed_data(self) -> None:
        paths = ["/api/academic/meta", "/api/students?limit=2", "/api/catalog/courses?limit=2",
                 "/api/classrooms?limit=2", "/api/textbooks?limit=2", "/api/teaching/classes?limit=2",
                 "/api/schedules?limit=2", "/api/exams?limit=2", "/api/announcements?limit=2",
                 "/api/evaluations?limit=2", "/api/programs/requirements?limit=2",
                 "/api/admin/workbench", "/api/teacher/workbench"]
        teacher = self.login("teacher_lisi")
        for path in paths:
            token = teacher if path == "/api/teacher/workbench" else self.admin
            status, body = self.api("GET", path, token)
            self.assertEqual(status, 200, (path, body))
            self.assertTrue(body, path)
            if isinstance(body, dict) and "items" in body:
                self.assertTrue(body["items"], path)
            if isinstance(body, dict) and "total" in body:
                self.assertGreater(body["total"], 0, path)

    def test_seed_counts_and_grade_state_coverage(self) -> None:
        status, body = self.api("GET", "/api/testdata/status", self.admin)
        self.assertEqual(status, 200)
        counts = body["counts"]
        self.assertEqual({k: counts[k] for k in ("users", "students", "courses", "classes", "grades")},
                         {"users": 9, "students": 50, "courses": 14, "classes": 14, "grades": 270})
        self.assertEqual(body["seed_version"], "v2")
        states = {}
        for class_id in range(1, 15):
            rows = self.grades(self.admin, class_id)
            self.assertEqual(rows["total"], len(rows["items"]))
            self.assertIsNotNone(rows["state"], f"class {class_id} 混态")
            states[class_id] = rows["state"]
        self.assertEqual(states, {1: "PUBLISHED", 2: "PUBLISHED", 3: "ARCHIVED", 4: "DRAFT",
                                  5: "DRAFT", 6: "SUBMITTED", 7: "SUBMITTED", 8: "SUBMITTED",
                                  9: "REVIEWED", 10: "ARCHIVED", 11: "REVIEWED", 12: "PUBLISHED",
                                  13: "DRAFT", 14: "PUBLISHED"})


class EnrollmentTests(ApiTestBase):
    def test_course_states_duplicate_and_conflict_rules(self) -> None:
        student = self.login("student_zhangsan")
        status, body = self.api("GET", "/api/courses?term=2026-fall", student)
        self.assertEqual(status, 200, body)
        by_id = {item["class_id"]: item for item in body["items"]}
        self.assertEqual(by_id[3]["status"], "duplicate")
        self.assertEqual(by_id[10]["status"], "time_conflict")
        self.assertEqual(by_id[13]["status"], "full")
        status, dup = self.api("POST", "/api/enroll", student, {"class_id": 3},
                               {"Idempotency-Key": "dup-course-1"})
        self.assertEqual((status, dup["code"], dup["detail"]["existing_class_id"]),
                         (409, "ALREADY_ENROLLED", 1))
        mine = self.api("GET", "/api/enrollments/mine", student)[1]
        self.assertEqual(mine["credit_total"], 18)
        self.assertEqual(len(mine["items"]), 6)
        status, conflict = self.api("POST", "/api/enroll", student, {"class_id": 10},
                                    {"Idempotency-Key": "conflict-1"})
        self.assertEqual((status, conflict["code"]), (409, "TIME_CONFLICT"))
        # 先退掉与 class 13 时间冲突的人工智能导论，确认容量校验仍返回 CLASS_FULL。
        self.assertEqual(self.api("POST", "/api/drop", student,
                                  {"class_id": 12, "reason": "容量校验前清理时间冲突"})[0], 200)
        status, full = self.api("POST", "/api/enroll", student, {"class_id": 13},
                                {"Idempotency-Key": "full-1"})
        self.assertEqual((status, full["code"]), (409, "CLASS_FULL"))
        self.assertNotIn("password_hash", json.dumps(body, ensure_ascii=False))

    def test_enroll_credit_limit_drop_reenroll_and_waitlist(self) -> None:
        student = self.login("student_zhangsan")
        courses = {x["class_id"]: x for x in self.api("GET", "/api/courses?term=2026-fall", student)[1]["items"]}
        # 初始 18 学分；class 7 为可选的 3 学分课程。满额时返回正确错误码。
        before = courses[7]["enrolled"]
        status, body = self.api("POST", "/api/enroll", student, {"class_id": 7},
                                {"Idempotency-Key": "zhang-class7"})
        self.assertEqual(status, 200, body)
        self.assertEqual((body["state"], body["credit_total"]), ("ENROLLED", 21))
        after = self.api("GET", "/api/courses?term=2026-fall", student)[1]
        class7 = next(x for x in after["items"] if x["class_id"] == 7)
        self.assertEqual(class7["enrolled"], before + 1)
        # 对同一幂等键重试不得重复占座、重复计分。
        replay = self.api("POST", "/api/enroll", student, {"class_id": 7},
                          {"Idempotency-Key": "zhang-class7"})
        self.assertEqual(replay[0], 200, replay[1])
        self.assertEqual(replay[1].get("credit_total"), 21)
        mine = self.api("GET", "/api/enrollments/mine", student)[1]
        self.assertEqual(len([x for x in mine["items"] if x["class_id"] == 7]), 1)
        # 继续选 3 学分可到 24；再选 3 或 4 学分被学分上限拒绝。
        picked = []
        for class_id in (8, 9, 14):
            status, body = self.api("POST", "/api/enroll", student, {"class_id": class_id},
                                    {"Idempotency-Key": f"credit-{class_id}"})
            if status == 200:
                picked.append(class_id)
                self.assertLessEqual(body["credit_total"], 24)
            else:
                self.assertEqual(body["code"], "CREDIT_LIMIT_EXCEEDED", (class_id, body))
        self.assertEqual(picked, [8])
        # 退回一门释放学分后重选，课表不得出现时间冲突。
        status, drop = self.api("POST", "/api/drop", student, {"class_id": 12, "reason": "调整修读计划"})
        self.assertEqual(status, 200, drop)
        self.assertEqual(drop["state"], "DROPPED")
        again = self.api("POST", "/api/enroll", student, {"class_id": 12, "reason": "重新选回"},
                         {"Idempotency-Key": "zhang-reenroll12"})
        self.assertEqual(again[0], 200, again[1])
        # 满员课加入候补；已选该课的学生退课触发队首递补（预置队列首位为 student_id=3）。
        status, waiting = self.api("POST", "/api/waitlist", student, {"class_id": 13})
        self.assertEqual((status, waiting.get("state")), (200, "WAITLISTED"))
        lina = self.login("student_lina")
        status, dropped = self.api("POST", "/api/drop", lina, {"class_id": 13, "reason": "转专业退课"})
        self.assertEqual(status, 200, dropped)
        self.assertIsNotNone(dropped.get("promoted"), dropped)
        self.assertEqual(dropped["promoted"]["state"], "ENROLLED")
        zh_mine = self.api("GET", "/api/enrollments/mine", student)[1]
        self.assertEqual(len(zh_mine["waitlist"]), 1)
        self.assertIn(13, {x["class_id"] for x in courses.values() if x["status"] == "full"})

    def test_timetable_is_conflict_free_and_csv_exports(self) -> None:
        student = self.login("student_zhangsan")
        status, timetable = self.api("GET", "/api/timetable/mine?term=2026-fall", student)
        self.assertEqual(status, 200, timetable)
        self.assertEqual(timetable["total"], 12)
        self.assertTrue(all(not x["conflict"] for x in timetable["days"]), timetable)
        class_ids = {x["class_id"] for x in timetable["days"]}
        self.assertEqual(len(class_ids), 6)
        status, csv_text = self.api("GET", f"/api/timetable/export?term=2026-fall", student)
        self.assertEqual(status, 200)
        self.assertEqual(csv_text[0], "\ufeff")
        self.assertIn("星期", csv_text.splitlines()[0])
        self.assertEqual(len(csv_text.strip().splitlines()), 13)
        # 教师只看到本人教学班，管理员默认看到全校排课。
        teacher = self.login("teacher_lisi")
        teacher_slots = self.api("GET", "/api/timetable/mine?term=2026-fall", teacher)[1]
        self.assertEqual({x["teacher_name"] for x in teacher_slots["days"]}, {"李四"})
        admin_slots = self.api("GET", "/api/timetable/mine?term=2026-fall", self.admin)[1]
        self.assertEqual(admin_slots["total"], 28)


class GradeWorkflowTests(ApiTestBase):
    def test_students_only_see_published_or_archived_grades(self) -> None:
        student = self.login("student_zhangsan")
        status, body = self.api("GET", "/api/grades", student)
        self.assertEqual(status, 200, body)
        self.assertTrue(body["items"])
        self.assertTrue(all(x["state"] in ("PUBLISHED", "ARCHIVED") for x in body["items"]), body)
        self.assertEqual({x["state"] for x in body["items"]} & {"DRAFT", "SUBMITTED", "REVIEWED"}, set())
        self.assertEqual(len(self.api("GET", "/api/grades?class_id=4", student)[1]["items"]), 0)
        self.assertEqual(len(self.api("GET", "/api/grades?class_id=5", student)[1]["items"]), 0)
        published = self.grades(student, 1)
        self.assertGreater(published["total"], 0)
        self.assertTrue(all(x["state"] == "PUBLISHED" for x in published["items"]))
        # 角色数据范围：教师只取本人授课班，院系管理员只取本院系。
        teacher = self.login("teacher_lisi")
        teacher_rows = self.api("GET", "/api/grades", teacher)[1]
        self.assertEqual({x["class_id"] for x in teacher_rows["items"]}, {1, 5, 8, 9, 12})
        college = self.login("college_admin_math")
        college_rows = self.api("GET", "/api/grades", college)[1]
        self.assertGreater(college_rows["total"], 0)
        self.assertLess(college_rows["total"], 270)

    def test_full_grade_lifecycle_amendment_audit_and_reset(self) -> None:
        student = self.login("student_zhangsan")
        teacher = self.login("teacher_lisi")
        college = self.login("college_admin_math")
        self.assertEqual(self.grades(student, 5)["total"], 0)
        draft = self.grades(teacher, 5)
        self.assertEqual((draft["state"], draft["total"]), ("DRAFT", 21))
        items = [{"student_id": x["student_id"], "usual_score": x["usual_score"],
                  "final_score": x["final_score"]} for x in draft["items"]]
        first = next(x for x in items if x["student_id"] == 1)
        first.update(usual_score=84, final_score=81)
        status, saved = self.api("POST", "/api/grades/draft", teacher, {"class_id": 5, "items": items})
        self.assertEqual(status, 200, saved)
        self.assertEqual((saved["state"], saved["count"]), ("DRAFT", 21))
        # 任一行越界则整批拒绝，先前合法行也不得被部分写入。
        bad_items = [dict(x) for x in items]
        bad_items[0]["final_score"] = 100
        bad_items[1]["usual_score"] = 101
        status, bad = self.api("POST", "/api/grades/draft", teacher, {"class_id": 5, "items": bad_items})
        self.assertEqual((status, bad["code"]), (400, "GRADE_OUT_OF_RANGE"))
        rows = self.grades(teacher, 5)["items"]
        self.assertEqual(next(x for x in rows if x["student_id"] == 1)["total_score"], 82)
        self.assertNotEqual(next(x for x in rows if x["student_id"] == 1)["final_score"], 100)
        status, submitted = self.api("POST", "/api/grades/submit", teacher, {"class_id": 5})
        self.assertEqual((status, submitted["state"], submitted["count"]), (200, "SUBMITTED", 21))
        self.assertEqual(self.grades(student, 5)["total"], 0)
        status, denied = self.api("POST", "/api/grades/review", teacher,
                                  {"class_id": 5, "action": "approve"})
        self.assertEqual((status, denied["code"]), (403, "FORBIDDEN"))
        status, reviewed = self.api("POST", "/api/grades/review", college,
                                    {"class_id": 5, "action": "approve", "comment": "审核通过"})
        self.assertEqual((status, reviewed["state"], reviewed["count"]), (200, "REVIEWED", 21))
        self.assertEqual(self.grades(student, 5)["total"], 0)
        status, published = self.api("POST", "/api/grades/publish", self.admin,
                                     {"class_id": 5, "reason": "学期成绩发布"})
        self.assertEqual((status, published["state"], published["count"]), (200, "PUBLISHED", 21))
        visible = self.grades(student, 5)
        # 学生只返回本人 1 条成绩，不返回同班其他 20 人的明细。
        self.assertEqual((visible["state"], visible["total"]), ("PUBLISHED", 1))
        self.assertEqual(next(x for x in visible["items"] if x["student_id"] == 1)["total_score"], 82)
        amend = {"student_id": 1, "class_id": 5, "final_score": 82, "reason": "复核期末试卷加分"}
        status, confirm = self.api("POST", "/api/grades/amend", self.admin, amend)
        self.assertEqual((status, confirm["code"]), (400, "AMEND_CONFIRM_REQUIRED"))
        self.assertEqual(next(x for x in self.grades(student, 5)["items"] if x["student_id"] == 1)["total_score"], 82)
        status, amended = self.api("POST", "/api/grades/amend", self.admin, dict(amend, confirm=True))
        self.assertEqual(status, 200, amended)
        self.assertEqual(next(x for x in self.grades(student, 5)["items"] if x["student_id"] == 1)["total_score"], 83)
        status, audit = self.api("GET", "/api/audit?object_type=grade&limit=30", self.admin)
        self.assertEqual(status, 200, audit)
        reasons = [x["reason"] for x in audit["items"]]
        self.assertIn("复核期末试卷加分", reasons)
        self.assertTrue(any("发布" in (r or "") for r in reasons), reasons)
        self.assertTrue(all({"actor_name", "operated_at", "trace_id"} <= set(x) for x in audit["items"]))
        status, archived = self.api("POST", "/api/grades/archive", self.admin, {"class_id": 5})
        self.assertEqual((status, archived["state"], archived["count"]), (200, "ARCHIVED", 21))
        after = self.grades(student, 5)
        self.assertEqual((after["state"], after["total"]), ("ARCHIVED", 1))
        self.assertEqual(next(x for x in after["items"] if x["student_id"] == 1)["total_score"], 83)
        # 重置恢复初始种子，同时保留管理员会话；此前所有修改回退。
        status, reset = self.api("POST", "/api/testdata/reset", self.admin)
        self.assertEqual(status, 200)
        self.assertEqual(reset["counts"]["grades"], 270)
        self.assertEqual(self.grades(self.login("teacher_lisi"), 5)["state"], "DRAFT")
        self.assertEqual(self.api("GET", "/api/auth/me", self.admin)[0], 200)


class ConcurrencyAndFrontendTests(ApiTestBase):
    def test_concurrent_same_idempotency_key_creates_single_enrollment(self) -> None:
        token = self.login("student_zhangsan")
        before = next(x for x in self.api("GET", "/api/courses?term=2026-fall", token)[1]["items"] if x["class_id"] == 7)

        def one(_: int) -> Tuple[int, Any]:
            return self.call("POST", "/api/enroll", token, {"class_id": 7},
                             {"Idempotency-Key": "race-same-key"})

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(one, range(8)))
        ok = [r for r in results if r[0] == 200]
        self.assertEqual(len(ok), 8, results)
        after = next(x for x in self.api("GET", "/api/courses?term=2026-fall", token)[1]["items"] if x["class_id"] == 7)
        self.assertEqual(after["enrolled"], before["enrolled"] + 1)
        mine = self.api("GET", "/api/enrollments/mine", token)[1]
        self.assertEqual(len([x for x in mine["items"] if x["class_id"] == 7]), 1)
        self.assertEqual(mine["credit_total"], 21)
        # 并发结束后同一学生再换幂等键，不应跨班重复选同一门课程。
        status, conflict = self.api("POST", "/api/enroll", token, {"class_id": 3},
                                    {"Idempotency-Key": "race-new-key"})
        self.assertEqual((status, conflict["code"]), (409, "ALREADY_ENROLLED"))

    def test_frontend_assets_served_and_javascript_parses(self) -> None:
        node = shutil.which("node")
        self.assertIsNotNone(node, "需要 node 来做前端语法自检")
        scripts = sorted((ROOT / "web" / "js").rglob("*.js"))
        self.assertGreaterEqual(len(scripts), 15)
        for script in scripts:
            with self.subTest(script=script.name):
                proc = subprocess.run([node, "--check", str(script)], capture_output=True, text=True, timeout=20)
                self.assertEqual(proc.returncode, 0, proc.stderr)
        for path, marker in [("/", "<div id=\"app\""), ("/web/styles.css", "--primary:"),
                             ("/web/js/app.js", "renderDashboard")]:
            status, body = self.api("GET", path)
            self.assertEqual(status, 200, path)
            self.assertIn(marker, body, path)
        status, page_js = self.api("GET", "/web/js/pages/grades.js")
        self.assertEqual(status, 200)
        self.assertGreater(len(page_js), 1000)
        status, html = self.api("GET", "/")
        self.assertEqual(status, 200)
        for baseline in ("/web/styles.css", "/web/js/app.js", "zh-CN"):
            self.assertIn(baseline, html)


if __name__ == "__main__":
    unittest.main(verbosity=2)
