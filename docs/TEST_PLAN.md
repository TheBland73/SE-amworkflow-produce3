# 测试计划、用例与验收证据

## 1. 验证策略

- **后端回归**：`python -B -X utf8 -m unittest discover -s tests -p "test_*.py" -v`。启动真实临时 HTTP 服务、经公开 API 操作；不使用内部函数代替验收。覆盖认证、RBAC/数据范围、选退课规则、候补递补、并发幂等、课表冲突与 CSV、成绩可见性、完整状态机、二次确认、审计与重置。
- **真实浏览器端到端**：`node tests/e2e_browser.mjs`。通过 Chrome/Playwright 操作实际页面控件，同时用公开 API 独立核对持久化状态；不读取或注入页面内部状态。收集 pageerror、console.error、HTTP≥400、requestfailed 与截图，输出机器可读报告。
- **静态与结构检查**：所有后端文件 `py_compile`；所有前端模块与新脚本 `node --check`；种子数据与数据库模式经服务加载和业务查询验证。

## 2. 测试用例矩阵

| 编号 | 风险/验收目标 | 可观察结果 | 自动化承载 |
|---|---|---|---|
| T01 | 登录、登出、错误码、默认数据计数 | 公开健康检查正常；错误凭证不产生会话；v2 计数匹配 | `AuthAndScopeTests.test_health_login_logout_and_error_envelope`、`test_seed_counts_and_grade_state_coverage` |
| T02 | 写接口权限及横向/纵向越权 | 无权限角色收到 403，院系管理员只操作本院系，领导只读 | `AuthAndScopeTests.test_write_endpoints_enforce_role_boundaries` |
| T03 | 教务扩展有真实数据 | 学籍/课程/考试/公告等角色范围可见且非空 | `AuthAndScopeTests.test_academic_modules_return_nonempty_seed_data` |
| T04 | 重复选课、容量、冲突、候补、学分上限、退课再选 | 状态标签可区分；满员入候补，退课递补，已选学分准确 | `EnrollmentTests.test_course_states_duplicate_and_conflict_rules`、`test_enroll_credit_limit_drop_reenroll_and_waitlist` |
| T05 | 同幂等键并发 | 多线程只产生一条有效选课，无超卖/重复记录 | `ConcurrencyAndFrontendTests.test_concurrent_same_idempotency_key_creates_single_enrollment` |
| T06 | 课表可导出且无冲突 | 学生/教师/管理员视图正确；CSV 正确编码；教师、教室、学生时间不冲突 | `EnrollmentTests.test_timetable_is_conflict_free_and_csv_exports` |
| T07 | 成绩不可越权/提前泄露 | 学生仅在 PUBLISHED/ARCHIVED 看到本人已发布记录；草稿、提交、审核阶段不可见 | `GradeWorkflowTests.test_students_only_see_published_or_archived_grades` |
| T08 | 成绩总评、整批拒绝 | 95/85→89；任一非法行整批 400，合法行不落库 | `GradeWorkflowTests.test_full_grade_lifecycle_amendment_audit_and_reset` |
| T09 | 业务状态机与修改已发布 | DRAFT→SUBMITTED→（退回 DRAFT）→SUBMITTED→REVIEWED→PUBLISHED→ARCHIVED；缺确认/原因 400；修改前后可查 | 同上 |
| T10 | 审计与重置 | 新成绩操作均含操作者/角色/时间/trace_id/原因和前后值；重置后回到 v2 种子且保留当前管理员会话 | 同上；E2E 逐项检查 |
| T11 | 前端资源与语法 | `/`、CSS、各 JS 模块可访问且语法有效 | `ConcurrencyAndFrontendTests.test_frontend_assets_served_and_javascript_parses` |
| E01 | 管理员页面二次确认重置 | 实际点击危险确认后，数据库回到 300 选课/270 成绩 | E2E step 1–2 |
| E02 | 学生选课/退课 | CS202 从可选→已选，学分18→21；确认退课后页面/接口回到18且恢复卡片 | E2E step 3–5 |
| E03 | 教师草稿与提交 | 21行整班保存，张三89；提交后整班只读 SUBMITTED，学生仍不可见 | E2E step 6–8 |
| E04 | 审核退回与修改重提 | 空原因页面拦截且状态不变；有原因退回 DRAFT；修改期末88总分91后重提 | E2E step 9–11 |
| E05 | 审核发布与二次确认更正 | 审核通过 REVIEWED；发布后学生可见；已发布修改需确认和原因，96/90→92 | E2E step 12–14 |
| E06 | 归档终态 | 操作后整班 ARCHIVED，学生看到92 | E2E step 15、学生复查 |
| E07 | 审计页面与接口 | 总记录16（种子5+新11）；九条成绩流程记录原因完整、前后快照非空、trace_id存在；页面显示更正原因 | E2E step 16 |
| E08 | 数据恢复与无前端异常 | 重置后健康检查 ok、300选课、270成绩；全套截图17张、issues=0 | E2E 最后一步与 `report.json` |

## 3. 本次最终实测结果

后端回归（2026-12-28，交付仓库根目录）：

```text
Ran 11 tests in 7.333s
OK
```

其中完整成绩生命周期测试实际覆盖草稿保存、非法行整体回滚、提交、教师越权审核 403、院系管理员审核通过、管理员发布、学生仅见本人、修改缺确认 400、修改成功、审计原因及字段、归档、重置恢复初始种子。

真实浏览器端到端（Chrome 1440×900，交付后端 `127.0.0.1:8877`）：

```text
PASS 直接调用管理员重置接口，确认种子基线 {"seed_version":"v2","enrollments":300,"grades":270}
PASS 管理员在页面二次确认重置数据 {"success":true,"seed_version":"v2"}
PASS 学生在选课中心选修CS202，页面与接口均显示21学分 {"credit_total":21,"class_id":7}
PASS 学生在确认弹窗退选CS202，页面与接口恢复18学分 {"state":"DROPPED","credit_total":18}
PASS 教师保存整班21条草稿，张三总评按规则更新为89 {"count":21,"total_score":89}
PASS 教师提交审核，整班进入只读SUBMITTED {"count":21,"total_score":89}
PASS 管理员退回成绩；未填原因被页面拦截，填写原因后整班回到DRAFT {"count":21}
PASS 教师按退回意见修改并重新提交，张三期末88、总评91 {"count":21,"total_score":91}
PASS 管理员审核通过，整班进入REVIEWED等待发布 {"count":21}
PASS 管理员正式发布成绩，整班进入PUBLISHED {"count":21,"total_score":91}
PASS 管理员二次确认修改已发布成绩并填写原因，张三总评更新为92 {"updated":1,"total_score":92}
PASS 管理员归档成绩，整班进入ARCHIVED终态 {"count":21,"total_score":92}
PASS 审计覆盖选退课及成绩草稿、提交、退回、重提、审核、发布、更正、归档，均留操作者与前后快照 {"total":16,"newRecords":11,"gradeWorkflowRecords":9}
PASS 学生端成绩页实际显示已归档的线性代数92分 {"rows":4}
PASS 验收结束重置服务数据，健康检查正常且回到v2种子基线 {"status":"ok","enrollments":300,"grades":270}
RESULT PASS; steps=15; screenshots=17; issues=0
```

完整机器可读证据：`docs/evidence/browser-e2e/report.json`；对应 17 张实际界面截图：`01-admin-testdata.png` 至 `17-student-final-grades.png`。

## 4. 验收清单

- [x] 应用可真实启动，API 与页面由同一服务提供，数据库可由种子初始化/重置。
- [x] 六类角色可登录，服务端 RBAC + 数据范围；越权写被拒绝并测试。
- [x] 学生选退课、候补、时间冲突、重复、容量、学分上限、并发幂等。
- [x] 课表实际显示与 CSV 导出，种子排课无教师/教室/学生冲突。
- [x] 教师整班成绩保存/提交，管理员退回/通过/发布/更正/归档，学生仅在发布后可见本人。
- [x] 危险/不可逆操作有二次确认；发布后修改有原因；错误有可见反馈。
- [x] 选退课与全部成绩写动作可审计、可追溯，业务与审计同事务。
- [x] 内置 v2 关系一致测试数据，页面与接口可重置并保留管理员会话。
- [x] 浅/深色令牌、响应式样式、加载/空/无权限态；实际浏览器全流程无脚本/网络错误。
- [x] 文档、源码、回归测试、真实截图与报告随仓库保存。

## 5. 明确边界

本次可运行实现聚焦于可验证的核心教务闭环和扩展查询/受控维护。未实现的生产扩展包括：Excel 批量导入导出、真实统一身份认证/SSO、消息推送/支付/图书馆等外部系统对接、多节点数据库与高可用、移动端专用交互增强、JS 框架构建管线。设计说明书保留这些后续演进目标；它们不作为当前已交付能力宣称。
