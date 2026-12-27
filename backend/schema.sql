-- 教务管理系统 SQLite 表结构
-- 全部表、CHECK、UNIQUE 与外键约束集中定义于此。

CREATE TABLE IF NOT EXISTS colleges (
    college_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS majors (
    major_id INTEGER PRIMARY KEY,
    college_id INTEGER NOT NULL REFERENCES colleges(college_id),
    name TEXT NOT NULL,
    UNIQUE (college_id, name)
);

CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin', 'college_admin', 'leader', 'sysadmin')),
    name TEXT NOT NULL,
    college_id INTEGER REFERENCES colleges(college_id),
    data_scope TEXT NOT NULL CHECK (data_scope IN ('self', 'college', 'all', 'readonly')),
    disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))
);

CREATE TABLE IF NOT EXISTS students (
    student_id INTEGER PRIMARY KEY,
    student_no TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    college_id INTEGER NOT NULL REFERENCES colleges(college_id),
    major_id INTEGER NOT NULL REFERENCES majors(major_id),
    grade INTEGER NOT NULL,
    user_id INTEGER REFERENCES users(user_id),
    status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'EXCHANGE', 'GRADUATED'))
);

CREATE TABLE IF NOT EXISTS courses (
    course_id INTEGER PRIMARY KEY,
    course_code TEXT NOT NULL UNIQUE,
    course_name TEXT NOT NULL,
    credit INTEGER NOT NULL CHECK (credit > 0),
    category TEXT NOT NULL,
    college_id INTEGER NOT NULL REFERENCES colleges(college_id)
);

CREATE TABLE IF NOT EXISTS classes (
    class_id INTEGER PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES courses(course_id),
    class_code TEXT NOT NULL UNIQUE,
    term TEXT NOT NULL,
    teacher_id INTEGER NOT NULL REFERENCES users(user_id),
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    enrolled INTEGER NOT NULL DEFAULT 0 CHECK (enrolled >= 0 AND enrolled <= capacity),
    room TEXT,
    max_credit INTEGER NOT NULL DEFAULT 20 CHECK (max_credit > 0)
);

CREATE TABLE IF NOT EXISTS class_schedule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    period_start INTEGER NOT NULL CHECK (period_start >= 1),
    period_end INTEGER NOT NULL CHECK (period_end >= 1 AND period_end >= period_start),
    room TEXT
);

CREATE TABLE IF NOT EXISTS enrollments (
    enroll_id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(student_id),
    class_id INTEGER NOT NULL REFERENCES classes(class_id),
    state TEXT NOT NULL CHECK (state IN (
        'NOT_SELECTED', 'WAITLISTED', 'ENROLLED', 'DROPPED',
        'FULL_REJECTED', 'TIME_CONFLICT', 'DUPLICATE', 'FORBIDDEN', 'PROCESSING', 'FAILED'
    )),
    idempotency_key TEXT UNIQUE,
    created_at TEXT NOT NULL,
    UNIQUE (student_id, class_id)
);

CREATE TABLE IF NOT EXISTS waitlist (
    wait_id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(student_id),
    class_id INTEGER NOT NULL REFERENCES classes(class_id),
    queued_at TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'WAITING' CHECK (state IN ('WAITING', 'PROMOTED', 'CANCELLED')),
    UNIQUE (student_id, class_id)
);

CREATE TABLE IF NOT EXISTS grades (
    grade_id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(student_id),
    class_id INTEGER NOT NULL REFERENCES classes(class_id),
    usual_score INTEGER CHECK (usual_score IS NULL OR (usual_score >= 0 AND usual_score <= 100)),
    final_score INTEGER CHECK (final_score IS NULL OR (final_score >= 0 AND final_score <= 100)),
    total_score INTEGER CHECK (total_score IS NULL OR (total_score >= 0 AND total_score <= 100)),
    state TEXT NOT NULL CHECK (state IN (
        'NOT_ENTERED', 'DRAFT', 'SUBMITTED', 'REVIEWED', 'PUBLISHED', 'ARCHIVED'
    )),
    UNIQUE (student_id, class_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    operated_at TEXT NOT NULL,
    ip TEXT,
    object_type TEXT NOT NULL,
    object_id INTEGER NOT NULL,
    before_value TEXT,
    after_value TEXT,
    reason TEXT,
    trace_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_object ON audit_logs (object_type, object_id);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seed_meta (
    seed_version TEXT NOT NULL,
    initialized_at TEXT NOT NULL,
    last_log TEXT NOT NULL
);

-- 教学资源、考试、公告、评教、教材与培养方案（v2）
CREATE TABLE IF NOT EXISTS classrooms (
    room_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    building TEXT NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    kind TEXT NOT NULL DEFAULT '普通教室',
    equipment TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS exams (
    exam_id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(class_id),
    name TEXT NOT NULL,
    exam_type TEXT NOT NULL DEFAULT '期末',
    exam_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room TEXT NOT NULL,
    invigilator TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'SCHEDULED'
        CHECK (status IN ('SCHEDULED', 'ONGOING', 'FINISHED', 'CANCELLED'))
);

CREATE TABLE IF NOT EXISTS announcements (
    announcement_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '教务通知',
    publisher_id INTEGER REFERENCES users(user_id),
    target_role TEXT NOT NULL DEFAULT 'all',
    pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
    published_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evaluations (
    evaluation_id INTEGER PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES students(student_id),
    class_id INTEGER NOT NULL REFERENCES classes(class_id),
    teaching_score INTEGER NOT NULL CHECK (teaching_score BETWEEN 1 AND 5),
    content_score INTEGER NOT NULL CHECK (content_score BETWEEN 1 AND 5),
    workload_score INTEGER NOT NULL CHECK (workload_score BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (student_id, class_id)
);

CREATE TABLE IF NOT EXISTS textbooks (
    textbook_id INTEGER PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES courses(course_id),
    title TEXT NOT NULL,
    isbn TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    publisher TEXT NOT NULL DEFAULT '',
    edition TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0)
);

CREATE TABLE IF NOT EXISTS program_requirements (
    requirement_id INTEGER PRIMARY KEY,
    major_id INTEGER NOT NULL REFERENCES majors(major_id),
    course_id INTEGER NOT NULL REFERENCES courses(course_id),
    requirement_type TEXT NOT NULL DEFAULT '必修',
    min_credit INTEGER NOT NULL CHECK (min_credit > 0),
    UNIQUE (major_id, course_id)
);
