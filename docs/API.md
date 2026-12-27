# API 清单与调用约定

Base URL 默认 `http://127.0.0.1:8000`。除 `/health`、`/api/auth/login`、`/api/auth/demo-accounts` 外，业务 API 均需 `Authorization: Bearer <token>`。JSON 请求需 `Content-Type: application/json`；写操作可带 `Idempotency-Key`。成功直接返回业务 JSON；错误使用对应 HTTP 状态码与 `{ "code": "...", "message": "...", "detail": ... }`。每个响应带请求追踪标识，业务写审计时同时留存 trace_id。

## 1. 健康、认证与会话

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/health` | 公开 | 服务、数据库、seed_version 与初始化时间 |
| GET | `/api/auth/demo-accounts` | 公开 | 九个演示账号、姓名、角色与公共演示密码 |
| POST | `/api/auth/login` | 公开 | `{username,password}` → `{token,user}` |
| GET | `/api/auth/me` | 已登录 | 当前用户与会话 |
| POST | `/api/auth/logout` | 已登录 | 注销并删除服务端会话 |

## 2. 测试数据

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/testdata/status` | 已登录 | 当前数据库表计数、种子版本与时间 |
| POST | `/api/testdata/init` | admin / sysadmin | 幂等初始化演示数据 |
| POST | `/api/testdata/reset` | admin / sysadmin | 恢复 v2 种子，保留当前管理员会话；清除业务修改、审计改动和旧会话 |

重置后的基线计数：users 9、colleges 4、majors 3、students 50、courses 14、classes 14、class_schedule 28、enrollments 300、waitlist 4、grades 270、classrooms 10、exams 7、announcements 8、evaluations 13、textbooks 12、program_requirements 24、audit_logs 5、config 5。`sessions` 是运行期会话数：API 重置保留已有登录会话，所以会随已登录客户端变化；CLI `--reset` 重建数据库后为 0，下次登录再增加。

## 3. 选课

| 方法 | 路径 | 权限 | 请求/响应要点 |
|---|---|---|---|
| GET | `/api/courses` | 已登录 | 课程卡片与状态：可选、已选、候补、满员、冲突、重复、学分上限；学生仅本人选课状态 |
| POST | `/api/enroll` | student | `{class_id}` 或课程/教学班标识；返回 enrollment、`credit_total`；校验容量、先修/重复/时间冲突/学分上限 |
| POST | `/api/drop` | student | `{class_id}`；返回 `state:"DROPPED"`、剩余 `enrolled` 与 `promoted`；不返回 credit_total，调用方重新查询汇总 |
| POST | `/api/waitlist` | student | `{class_id}`；满员时进入候补队列 |
| GET | `/api/enrollments/mine` | student | 本人已选列表、候补与 `credit_total` |

`Idempotency-Key` 同一键的重放与并发请求只产生一次选课；错误结构含稳定错误码、冲突详情与数据范围提示。

## 4. 课表

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/timetable/mine` | 已登录 | 按当前身份返回学生本人 / 教师本人 / 管理员指定范围课表与周视图 |
| GET | `/api/timetable/export` | 已登录 | 当前课表 CSV 导出（UTF-8 BOM，浏览器下载） |

排课数据满足教师、教室、学生选课时间不冲突；教务扩展也提供写入 `/api/schedules` 并在保存前检查冲突。

## 5. 成绩与状态机

| 方法 | 路径 | 权限 | 请求/响应要点 |
|---|---|---|---|
| GET | `/api/grades?class_id=N` | 已登录按范围 | 教师本人教学班整班；有审核范围的管理员按学院范围；学生仅本科已发布/归档记录，不含他人明细；未录入/草稿/已提交等不向学生泄露 |
| POST | `/api/grades/draft` | teacher | `{class_id,items:[{student_id,usual_score,final_score}]}`；全量校验、任一非法整批回滚；计算总评；状态 DRAFT；审计“保存成绩草稿” |
| POST | `/api/grades/submit` | teacher | `{class_id}`；整班 DRAFT→SUBMITTED；审计“提交成绩审核” |
| POST | `/api/grades/review` | college_admin / admin / sysadmin | `{class_id,action:"approve"|"reject",comment}`；退回必须填写 comment；整班 SUBMITTED→REVIEWED 或 DRAFT；审计 comment 作为原因 |
| POST | `/api/grades/publish` | admin / sysadmin（符合范围） | `{class_id,reason?}`；整班 REVIEWED→PUBLISHED；学生此时才可见；审计发布原因 |
| POST | `/api/grades/amend` | 有写权限的教务角色；teacher 被拒 | `{student_id,class_id?,usual_score?,final_score,reason,confirm:true}`；仅 PUBLISHED；必须二次确认和原因；写前后快照审计并保持 PUBLISHED |
| POST | `/api/grades/archive` | 发布权限 | `{class_id}`；整班 PUBLISHED→ARCHIVED；审计“成绩归档” |
| GET | `/api/audit` | admin / sysadmin | `limit`（1..200，超出请求截断并在 `truncated` 标出）、`object_type`、`object_id`；返回 `{items,total,truncated}`，按审计编号倒序 |

成绩范围 0..100；总评 = 平时×40% + 期末×60%，按整数四舍五入。示例：张三（student_id=1）在 class_id=5 的 21 人教学班初始 80/70→74、保存 95/85→89、改分 95/88→91、更正 96/90→92。状态集合：`NOT_ENTERED`、`DRAFT`、`SUBMITTED`、`REVIEWED`、`PUBLISHED`、`ARCHIVED`。

每个成绩写操作的成功分支在**同一 SQLite 事务**内写 audit_logs，失败（含审计写入失败）回滚业务；记录操作者、角色、时间、IP、对象、前后行快照、原因、trace_id。审计查询不修改记录。一次完整 UI 生命周期新增 2 条选退课记录与 9 条成绩记录（草稿保存 2、提交 2、退回 1、通过 1、发布 1、更正 1、归档 1）。

## 6. 教务运行扩展

| 类别 | GET | 写入 |
|---|---|---|
| 学籍/课程库 | `/api/students`、`/api/catalog/courses` | POST 新建、PUT `/{student_id}` / `/{course_id}`（admin / college_admin / sysadmin，按学院范围） |
| 资源 | `/api/classrooms`、`/api/textbooks`、`/api/teaching/classes` | POST 新建、PUT `/{room_id}` / `/{textbook_id}` / `/{class_id}`（admin / sysadmin） |
| 排课与考试 | `/api/schedules`、`/api/exams` | POST `/api/schedules`、POST/PUT `/api/exams`（admin / sysadmin），含冲突检查 |
| 公告 | `/api/announcements` | POST/PUT `/{announcement_id}`（admin / college_admin / sysadmin） |
| 评教 | `/api/evaluations` | POST（student），按本人选课与任务范围 |
| 培养方案 | `/api/programs/requirements` | POST（admin / sysadmin） |
| 工作台与元数据 | `/api/teacher/workbench`（teacher）、`/api/admin/workbench`（管理/领导只读角色）、`/api/academic/meta` | 只读聚合，用于业务页、图表与打印/导出一致展示 |

所有写入均由服务端再次校验角色、数据范围与字段；前端隐藏按钮只作为交互便利，不作为权限依据。
