// Real-browser acceptance against a running delivery backend.
// Required: Node.js >= 22, Chrome, and `npm install` in this repository.
//   EDU_BASE=http://127.0.0.1:8877 npm run test:e2e
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.EDU_BASE || 'http://127.0.0.1:8877';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.resolve(process.env.EDU_OUT || path.join(ROOT, 'docs', 'evidence', 'browser-e2e'));
fs.mkdirSync(OUT, { recursive: true });

const report = { base: BASE, startedAt: new Date().toISOString(), steps: [], screenshots: [], issues: [] };
const step = (name, details = {}) => {
  report.steps.push({ name, ...details });
  console.log(`PASS ${name}${Object.keys(details).length ? ' ' + JSON.stringify(details) : ''}`);
};

async function request(method, route, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${route} -> HTTP ${res.status}: ${text.slice(0, 500)}`);
  return { status: res.status, data };
}
async function apiLogin(username) {
  return (await request('POST', '/api/auth/login', { body: { username, password: 'Demo@123' } })).data.token;
}
async function resetDirect() {
  const admin = await apiLogin('admin_wangwu');
  await request('POST', '/api/testdata/reset', { token: admin, body: {} });
  const status = (await request('GET', '/api/testdata/status', { token: admin })).data;
  assert.equal(status.seed_version, 'v2');
  assert.equal(status.counts.enrollments, 300);
  assert.equal(status.counts.grades, 270);
  return status;
}
async function grades(token, classId = 5) {
  return (await request('GET', `/api/grades?class_id=${classId}`, { token })).data;
}
function rowOf(data, studentId = 1) {
  const row = data.items.find(r => Number(r.student_id) === studentId);
  assert.ok(row, `grade row for student ${studentId}`);
  return row;
}
function assertGrade(data, expected) {
  assert.equal(data.class_id, 5);
  assert.equal(data.state, expected.state);
  const row = rowOf(data);
  for (const key of ['usual_score', 'final_score', 'total_score']) {
    if (key in expected) assert.equal(row[key], expected[key], `student 1 ${key}`);
  }
  assert.ok(data.items.every(r => r.state === (expected.rowState || expected.state)), 'all class rows share expected state');
  return row;
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', err => report.issues.push(`pageerror: ${err.message}`));
page.on('console', msg => { if (msg.type() === 'error') report.issues.push(`console.error: ${msg.text()}`); });
page.on('response', res => { if (res.status() >= 400) report.issues.push(`http ${res.status()} ${res.request().method()} ${res.url()}`); });
page.on('requestfailed', req => report.issues.push(`requestfailed ${req.method()} ${req.url()} ${req.failure()?.errorText}`));

async function shot(name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  report.screenshots.push(path.relative(ROOT, file).replaceAll('\\', '/'));
}
async function login(username) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.locator('#login-form').waitFor({ state: 'visible' });
  await page.locator('#username').fill(username);
  await page.locator('#password').fill('Demo@123');
  await page.locator('#login-submit').click();
  await page.locator('.sidebar').waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('#main .page-loading'));
  await page.locator('#main h1').first().waitFor();
}
async function logout() {
  await page.locator('#profile-toggle').click();
  await page.locator('#logout-btn').waitFor({ state: 'visible' });
  await page.locator('#logout-btn').click();
  await page.locator('#login-form').waitFor({ state: 'visible' });
}
async function navigate(key) {
  await page.locator(`[data-nav="${key}"]`).click();
  await page.waitForFunction(() => !document.querySelector('#main .page-loading'));
  await page.locator('#main h1').first().waitFor();
}
async function clickAndRespond(selector, routePart, method = 'POST') {
  const waiter = page.waitForResponse(r => r.url().includes(routePart) && r.request().method() === method);
  await page.locator(selector).click();
  const response = await waiter;
  const text = await response.text();
  assert.equal(response.status(), 200, `${method} ${routePart}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
async function selectGradeClass() {
  await page.locator('#class-picker').waitFor({ state: 'visible' });
  const waiter = page.waitForResponse(r => r.url().includes('/api/grades?class_id=5') && r.request().method() === 'GET');
  await page.locator('#class-picker').selectOption('5');
  const response = await waiter;
  assert.equal(response.status(), 200);
  await page.locator('#grade-table').waitFor({ state: 'visible' });
}

let teacherToken;
let adminToken;
try {
  const initial = await resetDirect();
  step('直接调用管理员重置接口，确认种子基线', { seed_version: initial.seed_version, enrollments: initial.counts.enrollments, grades: initial.counts.grades });

  // 1. Administrator resets through the real test-data UI with two-step confirmation.
  await login('admin_wangwu');
  await navigate('testdata');
  await page.locator('#td-reset').waitFor({ state: 'visible' });
  await shot('01-admin-testdata');
  await page.locator('#td-reset').click();
  await page.locator('#danger-check').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#confirm-danger').isDisabled(), true, 'danger action starts disabled');
  await page.locator('#danger-check').check();
  assert.equal(await page.locator('#confirm-danger').isEnabled(), true, 'checking confirmation enables reset');
  const uiReset = await clickAndRespond('#confirm-danger', '/api/testdata/reset');
  assert.ok(uiReset.success, 'reset response success');
  await page.locator('#confirm-danger').waitFor({ state: 'detached' });
  step('管理员在页面二次确认重置数据', { success: uiReset.success, seed_version: uiReset.seed_version });
  await shot('02-admin-reset-complete');
  await logout();

  // 2. Student adds an available class and then drops it through confirmation UI.
  const studentToken = await apiLogin('student_zhangsan');
  await login('student_zhangsan');
  await navigate('courses');
  await page.locator('[data-act="enroll"][data-id="7"]').waitFor({ state: 'visible' });
  await shot('03-student-before-enroll');
  const enrolled = await clickAndRespond('[data-act="enroll"][data-id="7"]', '/api/enroll');
  assert.equal(enrolled.credit_total, 21);
  await page.locator('.course-grid [data-act="drop"][data-id="7"]').waitFor({ state: 'visible' });
  let mine = (await request('GET', '/api/enrollments/mine', { token: studentToken })).data;
  assert.equal(mine.credit_total, 21);
  assert.ok(mine.items.some(x => x.class_id === 7 && x.state === 'ENROLLED'));
  step('学生在选课中心选修CS202，页面与接口均显示21学分', { credit_total: enrolled.credit_total, class_id: 7 });
  await shot('04-student-enrolled');
  await page.locator('.course-grid [data-act="drop"][data-id="7"]').click();
  await page.locator('#confirm-drop').waitFor({ state: 'visible' });
  const dropped = await clickAndRespond('#confirm-drop', '/api/drop');
  assert.equal(dropped.state, 'DROPPED');
  await page.locator('.course-grid [data-act="enroll"][data-id="7"]').waitFor({ state: 'visible' });
  mine = (await request('GET', '/api/enrollments/mine', { token: studentToken })).data;
  assert.equal(mine.credit_total, 18);
  assert.ok(!mine.items.some(x => x.class_id === 7));
  step('学生在确认弹窗退选CS202，页面与接口恢复18学分', { state: dropped.state, credit_total: mine.credit_total });
  await shot('05-student-dropped');
  await logout();

  // 3. Teacher edits one real score, saves whole draft, submits for review.
  teacherToken = await apiLogin('teacher_lisi');
  let gradeData = await grades(teacherToken);
  assertGrade(gradeData, { state: 'DRAFT', usual_score: 80, final_score: 70, total_score: 74 });
  await login('teacher_lisi');
  await navigate('grades');
  await selectGradeClass();
  await page.locator('[data-row="1"]').waitFor({ state: 'visible' });
  await shot('06-teacher-draft');
  await page.locator('[data-field="usual"][data-sid="1"]').fill('95');
  await page.locator('[data-field="final"][data-sid="1"]').fill('85');
  assert.equal((await page.locator('[data-total="1"]').innerText()).trim(), '89');
  const saved = await clickAndRespond('#save-draft', '/api/grades/draft');
  assert.equal(saved.count, 21);
  await page.locator('#save-draft').waitFor({ state: 'visible' });
  gradeData = await grades(teacherToken);
  assertGrade(gradeData, { state: 'DRAFT', usual_score: 95, final_score: 85, total_score: 89 });
  step('教师保存整班21条草稿，张三总评按规则更新为89', { count: saved.count, total_score: 89 });
  await shot('07-teacher-saved');
  assert.equal(await page.locator('#submit-draft').isEnabled(), true);
  await page.locator('#submit-draft').click();
  await page.locator('#confirm-submit').waitFor({ state: 'visible' });
  const submitted = await clickAndRespond('#confirm-submit', '/api/grades/submit');
  assert.equal(submitted.count, 21);
  await page.waitForFunction(() => !document.querySelector('#submit-draft') && !!document.querySelector('#grade-table'));
  gradeData = await grades(teacherToken);
  assertGrade(gradeData, { state: 'SUBMITTED', usual_score: 95, final_score: 85, total_score: 89 });
  step('教师提交审核，整班进入只读SUBMITTED', { count: submitted.count, total_score: 89 });
  await shot('08-teacher-submitted');
  await logout();

  // 4. Administrator rejects once (empty reason is blocked), confirming a return to DRAFT.
  adminToken = await apiLogin('admin_wangwu');
  await login('admin_wangwu');
  await navigate('grades');
  await selectGradeClass();
  await page.locator('#review-reject').waitFor({ state: 'visible' });
  await shot('09-admin-submitted');
  await page.locator('#review-reject').click();
  await page.locator('#confirm-reject').waitFor({ state: 'visible' });
  await page.locator('#confirm-reject').click();
  await page.locator('#reject-err').waitFor({ state: 'visible' });
  assert.ok((await page.locator('#reject-err').innerText()).length > 0, 'empty rejection reason is rejected inline');
  assert.equal((await grades(adminToken)).state, 'SUBMITTED', 'empty reason leaves state unchanged');
  await page.locator('#reject-comment').fill('请核对张三的期末成绩录入');
  const rejected = await clickAndRespond('#confirm-reject', '/api/grades/review');
  assert.equal(rejected.count, 21);
  await page.locator('#review-reject').waitFor({ state: 'detached' });
  gradeData = await grades(adminToken);
  assertGrade(gradeData, { state: 'DRAFT', usual_score: 95, final_score: 85, total_score: 89 });
  step('管理员退回成绩；未填原因被页面拦截，填写原因后整班回到DRAFT', { count: rejected.count });
  await shot('10-admin-rejected');
  await logout();

  // 5. Teacher re-edits after rejection and resubmits.
  await login('teacher_lisi');
  await navigate('grades');
  await selectGradeClass();
  await page.locator('#save-draft').waitFor({ state: 'visible' });
  await page.locator('[data-row="1"]').waitFor({ state: 'visible' });
  await page.locator('[data-field="final"][data-sid="1"]').fill('88');
  assert.equal((await page.locator('[data-total="1"]').innerText()).trim(), '91');
  const savedAgain = await clickAndRespond('#save-draft', '/api/grades/draft');
  assert.equal(savedAgain.count, 21);
  await page.locator('#submit-draft').waitFor({ state: 'visible' });
  gradeData = await grades(teacherToken);
  assertGrade(gradeData, { state: 'DRAFT', usual_score: 95, final_score: 88, total_score: 91 });
  await shot('11-teacher-reedited');
  await page.locator('#submit-draft').click();
  await page.locator('#confirm-submit').waitFor({ state: 'visible' });
  const resubmitted = await clickAndRespond('#confirm-submit', '/api/grades/submit');
  assert.equal(resubmitted.count, 21);
  gradeData = await grades(teacherToken);
  assertGrade(gradeData, { state: 'SUBMITTED', usual_score: 95, final_score: 88, total_score: 91 });
  step('教师按退回意见修改并重新提交，张三期末88、总评91', { count: resubmitted.count, total_score: 91 });
  await logout();

  // 6. Admin approves, publishes, amends a published score with audit trail, then archives.
  await login('admin_wangwu');
  await navigate('grades');
  await selectGradeClass();
  await page.locator('#review-approve').waitFor({ state: 'visible' });
  await page.locator('#review-approve').click();
  await page.locator('#review-comment').waitFor({ state: 'visible' });
  await page.locator('#review-comment').fill('经复核，成绩录入与试卷一致，同意发布');
  const approved = await clickAndRespond('#confirm-approve', '/api/grades/review');
  assert.equal(approved.count, 21);
  await page.locator('#publish-grade').waitFor({ state: 'visible' });
  gradeData = await grades(adminToken);
  assertGrade(gradeData, { state: 'REVIEWED', usual_score: 95, final_score: 88, total_score: 91 });
  step('管理员审核通过，整班进入REVIEWED等待发布', { count: approved.count });
  await shot('12-admin-reviewed');
  await page.locator('#publish-grade').click();
  await page.locator('#confirm-publish').waitFor({ state: 'visible' });
  const published = await clickAndRespond('#confirm-publish', '/api/grades/publish');
  assert.equal(published.count, 21);
  await page.locator('#archive-grade').waitFor({ state: 'visible' });
  gradeData = await grades(adminToken);
  assertGrade(gradeData, { state: 'PUBLISHED', usual_score: 95, final_score: 88, total_score: 91 });
  step('管理员正式发布成绩，整班进入PUBLISHED', { count: published.count, total_score: 91 });
  await shot('13-admin-published');
  await page.locator('[data-amend="1"]').click();
  await page.locator('#amend-usual').waitFor({ state: 'visible' });
  await page.locator('#amend-usual').fill('96');
  await page.locator('#amend-final').fill('90');
  await page.locator('#amend-reason').fill('复核更正：依据成绩复核表调整张三平时与期末成绩');
  await page.locator('#amend-confirm').check();
  const amended = await clickAndRespond('#confirm-amend', '/api/grades/amend');
  await page.locator('#confirm-amend').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-total="1"]')?.textContent.trim() === '92');
  gradeData = await grades(adminToken);
  assertGrade(gradeData, { state: 'PUBLISHED', usual_score: 96, final_score: 90, total_score: 92 });
  step('管理员二次确认修改已发布成绩并填写原因，张三总评更新为92', { updated: amended.updated, total_score: 92 });
  await shot('14-admin-amended');
  await page.locator('#archive-grade').click();
  await page.locator('#confirm-archive').waitFor({ state: 'visible' });
  const archived = await clickAndRespond('#confirm-archive', '/api/grades/archive');
  assert.equal(archived.count, 21);
  await page.locator('#archive-grade').waitFor({ state: 'detached' });
  gradeData = await grades(adminToken);
  assertGrade(gradeData, { state: 'ARCHIVED', usual_score: 96, final_score: 90, total_score: 92 });
  step('管理员归档成绩，整班进入ARCHIVED终态', { count: archived.count, total_score: 92 });
  await shot('15-admin-archived');

  const audit = (await request('GET', '/api/audit?limit=200', { token: adminToken })).data;
  const freshAudit = audit.items.filter(x => !String(x.trace_id || '').startsWith('seed-'));
  assert.equal(audit.items.length, audit.total, 'the test log fits in the API page');
  assert.equal(freshAudit.length, 11, 'two enrollment records and nine grade workflow records are written');
  const gradeAudits = freshAudit.filter(x => x.object_type === 'grade');
  assert.equal(gradeAudits.length, 9);
  const reasons = gradeAudits.map(x => x.reason);
  assert.equal(reasons.filter(x => x === '保存成绩草稿').length, 2, 'both draft saves are audited');
  assert.equal(reasons.filter(x => x === '提交成绩审核').length, 2, 'both submissions are audited');
  assert.ok(reasons.includes('请核对张三的期末成绩录入'), 'rejection reason is audited');
  assert.ok(reasons.includes('经复核，成绩录入与试卷一致，同意发布'), 'approval comment is audited');
  assert.ok(reasons.some(x => x.includes('成绩发布')), 'publication is audited');
  assert.ok(reasons.includes('复核更正：依据成绩复核表调整张三平时与期末成绩'), 'amendment reason is audited');
  assert.ok(reasons.includes('成绩归档'), 'archive is audited');
  for (const item of gradeAudits) {
    assert.ok(item.actor_name && item.actor_role && item.operated_at && item.trace_id, 'audit identity and trace are present');
    assert.ok(item.before_value && item.after_value, 'audit preserves before and after snapshots');
  }
  const serializedAudit = JSON.stringify(freshAudit);
  for (const marker of ['复核更正', '请核对张三的期末成绩录入']) assert.ok(serializedAudit.includes(marker), `audit contains ${marker}`);
  report.audit = { total: audit.total, newRecords: freshAudit.length, gradeWorkflowRecords: gradeAudits.length, gradeReasons: reasons, samples: freshAudit.slice(0, 12).map(x => ({ actor: x.actor_name, object: x.object_type, reason: x.reason })) };
  step('审计覆盖选退课及成绩草稿、提交、退回、重提、审核、发布、更正、归档，均留操作者与前后快照', { total: audit.total, newRecords: freshAudit.length, gradeWorkflowRecords: gradeAudits.length });
  await navigate('audit');
  await page.locator('#main').getByText('复核更正：依据成绩复核表调整张三平时与期末成绩').first().waitFor({ state: 'visible' });
  await shot('16-admin-audit');
  await logout();

  // 7. Student sees the newly released archived score in the UI.
  await login('student_zhangsan');
  await navigate('grades');
  await page.waitForFunction(() => document.querySelector('#main h1')?.textContent.includes('我的成绩') && document.querySelector('#main')?.innerText.includes('线性代数'));
  const gradeRows = await page.locator('#main table tbody tr').allTextContents();
  const mathRow = gradeRows.find(x => x.includes('线性代数'));
  assert.ok(mathRow && mathRow.includes('92'), 'student sees released class-5 score 92');
  report.studentGrades = gradeRows.map(x => x.replace(/\s+/g, ' ').trim());
  step('学生端成绩页实际显示已归档的线性代数92分', { rows: gradeRows.length });
  await shot('17-student-final-grades');
  await logout();

  // 8. Return runtime database to the clean demonstration baseline.
  const finalAdmin = await apiLogin('admin_wangwu');
  await request('POST', '/api/testdata/reset', { token: finalAdmin, body: {} });
  const finalStatus = (await request('GET', '/api/testdata/status', { token: finalAdmin })).data;
  assert.equal(finalStatus.counts.enrollments, 300);
  assert.equal(finalStatus.counts.grades, 270);
  const health = (await request('GET', '/health')).data;
  assert.equal(health.status, 'ok');
  assert.equal(health.seed_version, 'v2');
  report.finalState = { health, counts: finalStatus.counts };
  step('验收结束重置服务数据，健康检查正常且回到v2种子基线', { status: health.status, enrollments: finalStatus.counts.enrollments, grades: finalStatus.counts.grades });

  assert.deepEqual(report.issues, [], 'no browser errors, console errors, failed requests, or HTTP >= 400 responses');
  report.result = 'PASS';
} catch (err) {
  report.result = 'FAIL';
  report.error = err.stack || String(err);
  try { await shot('failure'); } catch {}
  console.error(report.error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`RESULT ${report.result}; steps=${report.steps.length}; screenshots=${report.screenshots.length}; issues=${report.issues.length}`);
  console.log(`REPORT ${path.join(OUT, 'report.json')}`);
  await browser.close();
}
