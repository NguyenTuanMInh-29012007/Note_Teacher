import base64
import calendar
import io
import json
import os
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import List, Optional

import certifi
import pymysql
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).parent
load_dotenv(BASE / ".env", override=True)

MYSQL_HOST = os.environ.get("MYSQL_HOST", "127.0.0.1")
MYSQL_PORT = int(os.environ.get("MYSQL_PORT", "3306"))
MYSQL_USER = os.environ.get("MYSQL_USER", "root")
MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
MYSQL_DATABASE = os.environ.get("MYSQL_DATABASE", "note_teacher")
MYSQL_SSL = os.environ.get("MYSQL_SSL", "").lower() in ("1", "true", "yes")
SSL_KWARGS = (
    {"ssl_ca": certifi.where(), "ssl_verify_cert": True, "ssl_verify_identity": True}
    if MYSQL_SSL
    else {}
)

app = FastAPI(title="Note Teacher - Sổ gia sư")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DAY_NAMES = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"]


class _DBSession:
    def __init__(self, conn):
        self.conn = conn
        self.cur = conn.cursor()

    def execute(self, sql: str, params=None):
        self.cur.execute(sql, params or ())
        return self.cur


@contextmanager
def db():
    load_dotenv(BASE / ".env", override=True)
    host = os.environ.get("MYSQL_HOST", "127.0.0.1")
    port = int(os.environ.get("MYSQL_PORT", "3306"))
    user = os.environ.get("MYSQL_USER", "root")
    password = os.environ.get("MYSQL_PASSWORD", "")
    database = os.environ.get("MYSQL_DATABASE", "note_teacher")

    conn = None
    last_err = None
    for h in ([host] if MYSQL_SSL else dict.fromkeys([host, "127.0.0.1", "localhost"])):
        try:
            ssl_opts = SSL_KWARGS if (MYSQL_SSL and h not in ("127.0.0.1", "localhost")) else {}
            conn = pymysql.connect(
                host=h,
                port=port,
                user=user,
                password=password,
                database=database,
                charset="utf8mb4",
                cursorclass=pymysql.cursors.DictCursor,
                autocommit=False,
                connect_timeout=15,
                **ssl_opts,
            )
            break
        except pymysql.MySQLError as e:
            last_err = e
            if e.args[0] == 2003:
                continue
            raise HTTPException(
                500,
                f"Lỗi kết nối MySQL ({e.args[0]}): {e.args[1] if len(e.args) > 1 else ''}",
            )

    if conn is None:
        code = last_err.args[0] if last_err else 2003
        msg = last_err.args[1] if last_err and len(last_err.args) > 1 else ""
        raise HTTPException(
            500,
            f"Lỗi kết nối MySQL ({code}): {msg}. Kiểm tra dịch vụ MySQL và file .env",
        )
    sess = _DBSession(conn)
    try:
        yield sess
        conn.commit()
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        sess.cur.close()
        conn.close()


def init_db():
    try:
        init_ssl = SSL_KWARGS if (MYSQL_SSL and MYSQL_HOST not in ("127.0.0.1", "localhost")) else {}
        conn = pymysql.connect(
            host=MYSQL_HOST,
            port=MYSQL_PORT,
            user=MYSQL_USER,
            password=MYSQL_PASSWORD,
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=True,
            **init_ssl,
        )
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"CREATE DATABASE IF NOT EXISTS `{MYSQL_DATABASE}` "
                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
                cur.execute(f"USE `{MYSQL_DATABASE}`")
                sql_text = (BASE / "schema.sql").read_text(encoding="utf-8")
                for stmt in sql_text.split(";"):
                    s = stmt.strip()
                    if not s or s.upper().startswith("CREATE DATABASE") or s.upper().startswith("USE "):
                        continue
                    cur.execute(s)
                # Safe column migration for existing quizzes and quiz_attempts tables
                cur.execute("SHOW COLUMNS FROM quizzes LIKE 'subject'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quizzes ADD COLUMN subject VARCHAR(80) DEFAULT 'Chung' AFTER class_id")
                cur.execute("SHOW COLUMNS FROM quizzes LIKE 'mode'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quizzes ADD COLUMN mode VARCHAR(20) DEFAULT 'exam' AFTER title")
                cur.execute("SHOW COLUMNS FROM quizzes LIKE 'target_date'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quizzes ADD COLUMN target_date VARCHAR(10) DEFAULT '' AFTER mode")
                cur.execute("SHOW COLUMNS FROM quizzes LIKE 'time_limit_min'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quizzes ADD COLUMN time_limit_min INT DEFAULT 45 AFTER mode")
                cur.execute("SHOW COLUMNS FROM quiz_attempts LIKE 'subject'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quiz_attempts ADD COLUMN subject VARCHAR(80) DEFAULT 'Chung' AFTER class_id")
                cur.execute("SHOW COLUMNS FROM quiz_attempts LIKE 'player_name'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quiz_attempts ADD COLUMN player_name VARCHAR(100) DEFAULT 'Học sinh' AFTER subject")
                cur.execute("SHOW COLUMNS FROM quiz_attempts LIKE 'xp'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quiz_attempts ADD COLUMN xp INT DEFAULT 0 AFTER mode")
                cur.execute("SHOW COLUMNS FROM quiz_attempts LIKE 'analysis_json'")
                if not cur.fetchone():
                    cur.execute("ALTER TABLE quiz_attempts ADD COLUMN analysis_json LONGTEXT AFTER duration_sec")
        finally:
            conn.close()
    except Exception as e:
        print(f"[Note Teacher] Cảnh báo: chưa khởi tạo được MySQL ({e}). Hãy kiểm tra file .env!")


init_db()


class StudentIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    grade: str = ""
    phone: str = ""
    parent_name: str = ""
    parent_phone: str = ""
    address: str = ""
    note: str = ""


class ScheduleSlot(BaseModel):
    day_of_week: int = Field(ge=0, le=6)
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(pattern=r"^\d{2}:\d{2}$")


class ClassIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    student_id: Optional[int] = None
    student: str = ""
    subject: str = ""
    fee: int = Field(0, ge=0)
    color: str = "#0D9488"
    address: str = ""
    note: str = ""
    schedules: List[ScheduleSlot] = []
    generate_month: str = ""


class SessionIn(BaseModel):
    class_id: int
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    status: str = Field("done", pattern=r"^(scheduled|done|makeup|absent)$")
    note: str = ""


class SessionUpdate(BaseModel):
    date: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_time: Optional[str] = Field(None, pattern=r"^\d{2}:\d{2}$")
    end_time: Optional[str] = Field(None, pattern=r"^\d{2}:\d{2}$")
    status: Optional[str] = Field(None, pattern=r"^(scheduled|done|makeup|absent)$")
    note: Optional[str] = None


class PaymentToggle(BaseModel):
    class_id: int
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    is_paid: bool


def _py_weekday_to_vn(py_wd: int) -> int:
    return (py_wd + 1) % 7


def _generate_sessions_for_month(c: _DBSession, class_id: int, slots: List[ScheduleSlot], target_month: str) -> int:
    if not slots:
        return 0
    if not target_month:
        target_month = date.today().strftime("%Y-%m")
    try:
        year, mon = map(int, target_month.split("-"))
    except ValueError:
        return 0

    _, last_day = calendar.monthrange(year, mon)
    today = date.today()
    created = 0
    slot_map = {}
    for s in slots:
        slot_map.setdefault(s.day_of_week, []).append(s)

    for day in range(1, last_day + 1):
        d = date(year, mon, day)
        if d < today:
            continue
        dow = _py_weekday_to_vn(d.weekday())
        for slot in slot_map.get(dow, []):
            d_str = d.isoformat()
            exists = c.execute(
                "SELECT 1 FROM sessions WHERE class_id=%s AND date=%s AND start_time=%s",
                (class_id, d_str, slot.start_time),
            ).fetchone()
            if not exists:
                c.execute(
                    "INSERT INTO sessions(class_id, date, start_time, end_time, status, note) VALUES(%s,%s,%s,%s,%s,%s)",
                    (class_id, d_str, slot.start_time, slot.end_time, "scheduled", "Lịch học cố định"),
                )
                created += 1
    return created


def _validate_slots(slots: List[ScheduleSlot]):
    for s in slots:
        if s.end_time <= s.start_time:
            raise HTTPException(422, "Giờ kết thúc lịch dạy phải sau giờ bắt đầu")


SUMMARY_SQL = """
SELECT
  c.id, c.name, c.student_id, c.student, c.subject, c.fee, c.color, c.address, c.note,
  COALESCE(MAX(st.name), '') AS linked_student_name,
  COALESCE(MAX(st.parent_name), '') AS parent_name,
  COALESCE(MAX(st.parent_phone), '') AS parent_phone,
  COALESCE(SUM(CASE WHEN s.status IN ('done','makeup') THEN 1 ELSE 0 END), 0) AS taught,
  COALESCE(SUM(CASE WHEN s.status = 'absent' THEN 1 ELSE 0 END), 0) AS absent,
  COALESCE(SUM(CASE WHEN s.status = 'scheduled' THEN 1 ELSE 0 END), 0) AS scheduled_count,
  COALESCE(SUM(CASE WHEN s.status IN ('done','makeup') THEN
    TIMESTAMPDIFF(SECOND, CONCAT(s.date, ' ', s.start_time, ':00'), CONCAT(s.date, ' ', s.end_time, ':00')) / 3600.0
  ELSE 0 END), 0) AS hours
FROM classes c
LEFT JOIN students st ON st.id = c.student_id
LEFT JOIN sessions s ON s.class_id = c.id AND s.date LIKE %s
GROUP BY c.id, c.name, c.student_id, c.student, c.subject, c.fee, c.color, c.address, c.note
ORDER BY c.name
"""


@app.get("/api/health")
def health():
    with db() as c:
        c.execute("SELECT 1")
    return {"ok": True, "database": MYSQL_DATABASE}


@app.get("/api/bootstrap")
def bootstrap(month: str = ""):
    """Trả về toàn bộ dữ liệu khởi tạo (summary, students, sessions, notifications) trong 1 request."""
    return {
        "classes": summary(month),
        "students": list_students(),
        "sessions": list_sessions(None, month),
        "notifications": list_notifications(),
    }


# ---------- Students CRUD ----------
@app.get("/api/students")
def list_students():
    with db() as c:
        rows = c.execute(
            """
            SELECT st.id, st.name, st.grade, st.phone, st.parent_name, st.parent_phone, st.address, st.note, st.created_at,
                   COUNT(c.id) AS class_count
            FROM students st
            LEFT JOIN classes c ON c.student_id = st.id
            GROUP BY st.id, st.name, st.grade, st.phone, st.parent_name, st.parent_phone, st.address, st.note, st.created_at
            ORDER BY st.name
            """
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out.append(d)
    return out


@app.post("/api/students", status_code=201)
def create_student(body: StudentIn):
    with db() as c:
        cur = c.execute(
            """
            INSERT INTO students(name, grade, phone, parent_name, parent_phone, address, note)
            VALUES(%s,%s,%s,%s,%s,%s,%s)
            """,
            (body.name, body.grade, body.phone, body.parent_name, body.parent_phone, body.address, body.note),
        )
        return {"id": cur.lastrowid}


@app.put("/api/students/{student_id}")
def update_student(student_id: int, body: StudentIn):
    with db() as c:
        old = c.execute("SELECT name FROM students WHERE id=%s", (student_id,)).fetchone()
        if not old:
            raise HTTPException(404, "Học sinh không tồn tại")
        c.execute(
            """
            UPDATE students
            SET name=%s, grade=%s, phone=%s, parent_name=%s, parent_phone=%s, address=%s, note=%s
            WHERE id=%s
            """,
            (body.name, body.grade, body.phone, body.parent_name, body.parent_phone, body.address, body.note, student_id),
        )
        c.execute("UPDATE classes SET student=%s WHERE student_id=%s", (body.name, student_id))
        if (old.get("name") or "").strip():
            c.execute(
                "UPDATE classes SET student_id=%s, student=%s WHERE student_id IS NULL AND LOWER(TRIM(student))=LOWER(TRIM(%s))",
                (student_id, body.name, old["name"]),
            )
    return {"ok": True}


@app.delete("/api/students/{student_id}", status_code=204)
def delete_student(student_id: int):
    with db() as c:
        c.execute("DELETE FROM students WHERE id = %s", (student_id,))


# ---------- Summary & Classes CRUD ----------
@app.get("/api/summary")
def summary(month: str = ""):
    """Tổng hợp từng lớp. month = 'YYYY-MM' (để trống = tất cả)."""
    with db() as c:
        rows = c.execute(SUMMARY_SQL, (month + "%",)).fetchall()
        sched_rows = c.execute(
            "SELECT * FROM schedules ORDER BY day_of_week, start_time"
        ).fetchall()
        pay_rows = {}
        if month:
            for p in c.execute("SELECT class_id, is_paid, paid_at FROM payments WHERE month=%s", (month,)).fetchall():
                pay_rows[p["class_id"]] = {"is_paid": bool(p["is_paid"]), "paid_at": p["paid_at"]}

    sched_by_class = {}
    for sr in sched_rows:
        sched_by_class.setdefault(sr["class_id"], []).append(dict(sr))

    out = []
    for r in rows:
        d = dict(r)
        if d["linked_student_name"] and not d["student"]:
            d["student"] = d["linked_student_name"]
        d["taught"] = int(d["taught"] or 0)
        d["absent"] = int(d["absent"] or 0)
        d["scheduled_count"] = int(d["scheduled_count"] or 0)
        d["hours"] = round(float(d["hours"] or 0), 2)
        d["income"] = d["taught"] * int(d["fee"] or 0)
        d["schedules"] = sched_by_class.get(d["id"], [])
        pay = pay_rows.get(d["id"], {"is_paid": False, "paid_at": ""})
        d["is_paid"] = pay["is_paid"]
        d["paid_at"] = pay["paid_at"]
        out.append(d)
    return out


def _resolve_and_sync_student(c, student_id: Optional[int], raw_name: str, address: str = ""):
    clean_name = (raw_name or "").strip()
    if student_id:
        st = c.execute("SELECT id, name, address FROM students WHERE id=%s", (student_id,)).fetchone()
        if st:
            final_name = clean_name or st["name"]
            if clean_name and clean_name != st["name"]:
                c.execute("UPDATE students SET name=%s WHERE id=%s", (clean_name, student_id))
                c.execute("UPDATE classes SET student=%s WHERE student_id=%s", (clean_name, student_id))
            if address and not (st.get("address") or "").strip():
                c.execute("UPDATE students SET address=%s WHERE id=%s", (address, student_id))
            return student_id, final_name
    if clean_name:
        existing = c.execute(
            "SELECT id, name, address FROM students WHERE LOWER(TRIM(name))=LOWER(TRIM(%s)) LIMIT 1",
            (clean_name,),
        ).fetchone()
        if existing:
            if address and not (existing.get("address") or "").strip():
                c.execute("UPDATE students SET address=%s WHERE id=%s", (address, existing["id"]))
            return existing["id"], existing["name"]
        cur = c.execute(
            "INSERT INTO students(name, address) VALUES(%s,%s)",
            (clean_name, address),
        )
        return cur.lastrowid, clean_name
    return None, ""


@app.post("/api/classes", status_code=201)
def create_class(body: ClassIn):
    _validate_slots(body.schedules)
    with db() as c:
        student_id, student_name = _resolve_and_sync_student(c, body.student_id, body.student, body.address)

        cur = c.execute(
            "INSERT INTO classes(name, student_id, student, subject, fee, color, address, note) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
            (body.name, student_id, student_name, body.subject, body.fee, body.color, body.address, body.note),
        )
        class_id = cur.lastrowid

        for s in body.schedules:
            c.execute(
                "INSERT INTO schedules(class_id, day_of_week, start_time, end_time) VALUES(%s,%s,%s,%s)",
                (class_id, s.day_of_week, s.start_time, s.end_time),
            )

        target_month = body.generate_month or date.today().strftime("%Y-%m")
        created_sessions = _generate_sessions_for_month(c, class_id, body.schedules, target_month)

        if body.schedules:
            sched_text = ", ".join(
                f"{DAY_NAMES[s.day_of_week]} ({s.start_time}–{s.end_time})" for s in body.schedules
            )
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(%s,%s,%s,%s)",
                (
                    class_id,
                    f"Đã thêm lịch dạy: {body.name}",
                    f"Lịch: {sched_text}. Đã tự động thêm {created_sessions} buổi vào lịch tháng {target_month}.",
                    "schedule",
                ),
            )
    return {"id": class_id, "generated_sessions": created_sessions}


@app.put("/api/classes/{class_id}")
def update_class(class_id: int, body: ClassIn):
    _validate_slots(body.schedules)
    with db() as c:
        exists = c.execute("SELECT id FROM classes WHERE id=%s", (class_id,)).fetchone()
        if not exists:
            raise HTTPException(404, "Lớp không tồn tại")

        student_id, student_name = _resolve_and_sync_student(c, body.student_id, body.student, body.address)

        c.execute(
            """
            UPDATE classes
            SET name=%s, student_id=%s, student=%s, subject=%s, fee=%s, color=%s, address=%s, note=%s
            WHERE id=%s
            """,
            (body.name, student_id, student_name, body.subject, body.fee, body.color, body.address, body.note, class_id),
        )
        c.execute("DELETE FROM schedules WHERE class_id=%s", (class_id,))
        for s in body.schedules:
            c.execute(
                "INSERT INTO schedules(class_id, day_of_week, start_time, end_time) VALUES(%s,%s,%s,%s)",
                (class_id, s.day_of_week, s.start_time, s.end_time),
            )

        created_sessions = 0
        if body.schedules and body.generate_month:
            today_str = date.today().isoformat()
            c.execute(
                "DELETE FROM sessions WHERE class_id=%s AND status='scheduled' AND date>=%s AND date LIKE %s",
                (class_id, today_str, body.generate_month + "%"),
            )
            created_sessions = _generate_sessions_for_month(c, class_id, body.schedules, body.generate_month)
            sched_text = ", ".join(
                f"{DAY_NAMES[s.day_of_week]} ({s.start_time}–{s.end_time})" for s in body.schedules
            )
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(%s,%s,%s,%s)",
                (
                    class_id,
                    f"Cập nhật lịch dạy: {body.name}",
                    f"Lịch mới: {sched_text}. Đã cập nhật {created_sessions} buổi sắp tới.",
                    "schedule",
                ),
            )
    return {"ok": True, "generated_sessions": created_sessions}


@app.delete("/api/classes/{class_id}", status_code=204)
def delete_class(class_id: int):
    with db() as c:
        c.execute("DELETE FROM classes WHERE id = %s", (class_id,))


@app.post("/api/classes/{class_id}/generate-sessions")
def generate_class_sessions(class_id: int, month: str = ""):
    target_month = month or date.today().strftime("%Y-%m")
    with db() as c:
        cls = c.execute("SELECT name FROM classes WHERE id=%s", (class_id,)).fetchone()
        if not cls:
            raise HTTPException(404, "Lớp không tồn tại")
        rows = c.execute("SELECT day_of_week, start_time, end_time FROM schedules WHERE class_id=%s", (class_id,)).fetchall()
        slots = [ScheduleSlot(**dict(r)) for r in rows]
        if not slots:
            raise HTTPException(400, "Lớp chưa có lịch dạy cố định")
        created = _generate_sessions_for_month(c, class_id, slots, target_month)
        if created > 0:
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(%s,%s,%s,%s)",
                (
                    class_id,
                    f"Đã tạo lịch tháng {target_month}: {cls['name']}",
                    f"Đã thêm {created} buổi học tự động theo lịch cố định.",
                    "schedule",
                ),
            )
    return {"created": created}


# ---------- Sessions CRUD ----------
@app.get("/api/sessions")
def list_sessions(class_id: Optional[int] = None, month: str = ""):
    with db() as c:
        if class_id is not None:
            rows = c.execute(
                """
                SELECT s.*, c.name AS class_name, c.color AS class_color, c.student, c.subject
                FROM sessions s
                JOIN classes c ON c.id = s.class_id
                WHERE s.class_id = %s AND s.date LIKE %s
                ORDER BY s.date DESC, s.start_time DESC
                """,
                (class_id, month + "%"),
            ).fetchall()
        else:
            rows = c.execute(
                """
                SELECT s.*, c.name AS class_name, c.color AS class_color, c.student, c.subject
                FROM sessions s
                JOIN classes c ON c.id = s.class_id
                WHERE s.date LIKE %s
                ORDER BY s.date ASC, s.start_time ASC
                """,
                (month + "%",),
            ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/sessions", status_code=201)
def create_session(body: SessionIn):
    if body.end_time <= body.start_time:
        raise HTTPException(422, "Giờ kết thúc phải sau giờ bắt đầu")
    try:
        with db() as c:
            cur = c.execute(
                "INSERT INTO sessions(class_id, date, start_time, end_time, status, note) VALUES(%s,%s,%s,%s,%s,%s)",
                (body.class_id, body.date, body.start_time, body.end_time, body.status, body.note),
            )
            sid = cur.lastrowid
            if body.status == "scheduled":
                cls = c.execute("SELECT name FROM classes WHERE id=%s", (body.class_id,)).fetchone()
                if cls:
                    c.execute(
                        "INSERT INTO notifications(class_id, title, message, type) VALUES(%s,%s,%s,%s)",
                        (
                            body.class_id,
                            f"Lịch dạy mới: {cls['name']}",
                            f"Buổi học ngày {body.date} lúc {body.start_time}–{body.end_time}.",
                            "schedule",
                        ),
                    )
    except pymysql.IntegrityError:
        raise HTTPException(404, "Lớp không tồn tại")
    return {"id": sid}


@app.put("/api/sessions/{session_id}")
def update_session(session_id: int, body: SessionUpdate):
    with db() as c:
        row = c.execute("SELECT * FROM sessions WHERE id=%s", (session_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Buổi học không tồn tại")
        new_date = body.date if body.date is not None else row["date"]
        new_start = body.start_time if body.start_time is not None else row["start_time"]
        new_end = body.end_time if body.end_time is not None else row["end_time"]
        new_status = body.status if body.status is not None else row["status"]
        new_note = body.note if body.note is not None else row["note"]
        if new_end <= new_start:
            raise HTTPException(422, "Giờ kết thúc phải sau giờ bắt đầu")
        c.execute(
            "UPDATE sessions SET date=%s, start_time=%s, end_time=%s, status=%s, note=%s WHERE id=%s",
            (new_date, new_start, new_end, new_status, new_note, session_id),
        )
    return {"ok": True}


@app.delete("/api/sessions/{session_id}", status_code=204)
def delete_session(session_id: int):
    with db() as c:
        c.execute("DELETE FROM sessions WHERE id = %s", (session_id,))


# ---------- Payments ----------
@app.post("/api/payments")
def toggle_payment(body: PaymentToggle):
    with db() as c:
        paid_at = datetime.now().strftime("%Y-%m-%d %H:%M") if body.is_paid else ""
        c.execute(
            """
            INSERT INTO payments(class_id, month, is_paid, paid_at) VALUES(%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE is_paid=VALUES(is_paid), paid_at=VALUES(paid_at)
            """,
            (body.class_id, body.month, 1 if body.is_paid else 0, paid_at),
        )
    return {"ok": True, "is_paid": body.is_paid, "paid_at": paid_at}


# ---------- Notifications ----------
@app.get("/api/notifications")
def list_notifications():
    today_str = date.today().isoformat()
    tomorrow_str = (date.today() + timedelta(days=1)).isoformat()
    with db() as c:
        upcoming = c.execute(
            """
            SELECT s.id, s.class_id, s.date, s.start_time, s.end_time, c.name AS class_name, c.student
            FROM sessions s
            JOIN classes c ON c.id = s.class_id
            WHERE s.status = 'scheduled' AND s.date IN (%s, %s)
            ORDER BY s.date ASC, s.start_time ASC
            """,
            (today_str, tomorrow_str),
        ).fetchall()

        stored = c.execute(
            "SELECT * FROM notifications ORDER BY is_read ASC, id DESC LIMIT 30"
        ).fetchall()

    reminders = []
    for u in upcoming:
        when = "Hôm nay" if u["date"] == today_str else "Ngày mai"
        reminders.append(
            {
                "id": f"rem-{u['id']}",
                "session_id": u["id"],
                "class_id": u["class_id"],
                "title": f"Nhắc lịch {when}: {u['class_name']}",
                "message": f"{u['start_time']}–{u['end_time']}" + (f" · HS: {u['student']}" if u["student"] else ""),
                "type": "reminder",
                "is_read": 0,
                "is_reminder": True,
                "date": u["date"],
            }
        )

    out_stored = []
    for r in stored:
        d = dict(r)
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out_stored.append(d)

    return {
        "reminders": reminders,
        "notifications": out_stored,
    }


@app.post("/api/notifications/read-all")
def mark_all_notifications_read():
    with db() as c:
        c.execute("UPDATE notifications SET is_read = 1")
    return {"ok": True}


@app.post("/api/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int):
    with db() as c:
        c.execute("UPDATE notifications SET is_read = 1 WHERE id = %s", (notif_id,))
    return {"ok": True}


@app.delete("/api/notifications/{notif_id}", status_code=204)
def delete_notification(notif_id: int):
    with db() as c:
        c.execute("DELETE FROM notifications WHERE id = %s", (notif_id,))


# ---------- AI Chatbot ----------
def _get_gemini_key() -> str:
    return os.environ.get("GEMINI_API_KEY", "").strip()


class ChatTurn(BaseModel):
    role: str = Field(pattern=r"^(user|model)$")
    text: str


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    month: str = ""
    history: List[ChatTurn] = []


def _build_tutor_context(target_month: str) -> str:
    today = date.today()
    today_str = today.isoformat()
    tomorrow_str = (today + timedelta(days=1)).isoformat()
    m = target_month or today.strftime("%Y-%m")

    classes_data = summary(m)
    with db() as c:
        students_rows = c.execute(
            "SELECT id, name, grade, parent_name, parent_phone FROM students ORDER BY name"
        ).fetchall()
        today_sessions = c.execute(
            """
            SELECT s.*, c.name AS class_name, c.student
            FROM sessions s JOIN classes c ON c.id = s.class_id
            WHERE s.date IN (%s, %s)
            ORDER BY s.date ASC, s.start_time ASC
            """,
            (today_str, tomorrow_str),
        ).fetchall()
        month_sessions = c.execute(
            """
            SELECT s.date, s.start_time, s.end_time, s.status, s.note, c.id AS class_id, c.name AS class_name
            FROM sessions s JOIN classes c ON c.id = s.class_id
            WHERE s.date LIKE %s
            ORDER BY s.date ASC, s.start_time ASC
            LIMIT 60
            """,
            (m + "%",),
        ).fetchall()

    total_taught = sum(x["taught"] for x in classes_data)
    total_hours = round(sum(x["hours"] for x in classes_data), 2)
    total_income = sum(x["income"] for x in classes_data)
    paid_income = sum(x["income"] for x in classes_data if x["is_paid"])

    ctx = {
        "hom_nay": f"{DAY_NAMES[_py_weekday_to_vn(today.weekday())]}, {today_str}",
        "ngay_mai": tomorrow_str,
        "thang_dang_xem": m,
        "tong_quan_thang": {
            "so_lop": len(classes_data),
            "tong_buoi_da_day": total_taught,
            "tong_gio_day": total_hours,
            "tong_doanh_thu_vnd": total_income,
            "da_thu_vnd": paid_income,
            "chua_thu_vnd": total_income - paid_income,
        },
        "danh_sach_lop": [
            {
                "id": x["id"],
                "ten_lop": x["name"],
                "hoc_sinh": x["student"],
                "mon": x["subject"],
                "hoc_phi_buoi": x["fee"],
                "lich_co_dinh": [
                    f"{DAY_NAMES[s['day_of_week']]} {s['start_time']}-{s['end_time']}"
                    for s in x["schedules"]
                ],
                "da_day": x["taught"],
                "nghi": x["absent"],
                "sap_toi": x["scheduled_count"],
                "thanh_tien": x["income"],
                "da_thu_tien": x["is_paid"],
            }
            for x in classes_data
        ],
        "lich_hom_nay_va_ngay_mai": [dict(r) for r in today_sessions],
        "cac_buoi_trong_thang": [dict(r) for r in month_sessions],
        "hoc_sinh": [dict(r) for r in students_rows],
    }
    return json.dumps(ctx, ensure_ascii=False)


@app.post("/api/ai/chat")
def ai_chat(body: ChatIn):
    api_key = _get_gemini_key()
    if not api_key:
        raise HTTPException(500, "Chưa cấu hình GEMINI_API_KEY")

    context_json = _build_tutor_context(body.month)
    system_instruction = (
        "Bạn là Trợ lý AI thông minh tích hợp trong ứng dụng 'Note Teacher - Sổ Gia Sư'. "
        "Bạn giúp gia sư tra cứu nhanh dữ liệu trên web (lịch dạy hôm nay/ngày mai/tháng, doanh thu, học phí đã thu/chưa thu, lớp học, học sinh, báo cáo phụ huynh) "
        "VÀ cũng sẵn sàng trả lời mọi câu hỏi ngoài lề (phương pháp giảng dạy, giải bài tập, soạn giáo án, kiến thức chung...).\n\n"
        "QUY TẮC QUAN TRỌNG VỀ ĐƯỜNG LINK DẪN TRONG WEB:\n"
        "- Khi trả lời các câu hỏi liên quan đến dữ liệu hoặc chức năng trong web, hãy luôn chèn đường link điều hướng tiện ích ở cuối hoặc ngay cạnh mục liên quan bằng cú pháp chính xác sau:\n"
        "  + Mở tab Lớp & Tổng hợp: [[nav:classes|Xem Lớp & Tổng hợp]]\n"
        "  + Mở chi tiết 1 lớp cụ thể (thay <id> bằng id của lớp): [[nav:classes:<id>|Mở lớp <tên lớp>]]\n"
        "  + Mở tab Lịch dạy: [[nav:schedule|Xem Lịch dạy]]\n"
        "  + Mở tab Học sinh: [[nav:students|Xem Học sinh]]\n"
        "  + Mở tab Báo cáo phụ huynh: [[nav:report|Mở Báo cáo phụ huynh]]\n"
        "  + Mở Báo cáo phụ huynh của 1 lớp cụ thể: [[nav:report:<id>|Báo cáo lớp <tên lớp>]]\n"
        "- Nếu người dùng hỏi câu hỏi ngoài lề không liên quan đến dữ liệu web, cứ trả lời tự nhiên, hữu ích và không cần ép chèn link web.\n"
        "- Trả lời bằng tiếng Việt rõ ràng, ngắn gọn, dễ nhìn, dùng số tiền VNĐ có dấu phân cách.\n\n"
        f"DỮ LIỆU HIỆN TẠI TRONG WEB (JSON):\n{context_json}"
    )

    contents = []
    for turn in body.history[-8:]:
        contents.append({"role": turn.role, "parts": [{"text": turn.text}]})
    contents.append({"role": "user", "parts": [{"text": body.message}]})

    models_to_try = ["gemini-flash-lite-latest", "gemma-4-26b-a4b-it", "gemini-flash-latest"]
    last_err = "Không kết nối được AI"
    data = None

    for model_name in models_to_try:
        if model_name.startswith("gemma"):
            gemma_contents = list(contents)
            if gemma_contents:
                gemma_contents[0] = {
                    "role": "user",
                    "parts": [{"text": system_instruction + "\n\n---\nCâu hỏi của người dùng:\n" + gemma_contents[0]["parts"][0]["text"]}],
                }
            payload = {
                "contents": gemma_contents,
                "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1200},
            }
        else:
            payload = {
                "system_instruction": {"parts": [{"text": system_instruction}]},
                "contents": contents,
                "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1200},
            }

        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                break
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            last_err = f"Lỗi Gemini API ({e.code}): {err_body[:200]}"
            if e.code in (429, 500, 502, 503, 504, 404):
                continue
            raise HTTPException(502, last_err)
        except Exception as e:
            last_err = f"Không kết nối được Gemini API: {e}"
            continue

    if not data:
        raise HTTPException(502, last_err)

    candidates = data.get("candidates") or []
    if not candidates:
        raise HTTPException(502, "AI không trả về nội dung.")
    parts = candidates[0].get("content", {}).get("parts") or []
    reply = "".join(p.get("text", "") for p in parts).strip()
    return {"reply": reply or "Xin lỗi, tôi chưa có câu trả lời phù hợp."}


# ---------- Geocode & Shortest Route ----------
def _geocode_vn(query: str) -> dict:
    q = query.strip()
    if not q:
        raise HTTPException(400, "Vui lòng nhập địa chỉ")

    if "," in q:
        segs = [s.strip() for s in q.split(",")]
        if len(segs) == 2:
            try:
                return {"lat": float(segs[0]), "lng": float(segs[1]), "display_name": q}
            except ValueError:
                pass

    parts = [p.strip() for p in q.split(",") if p.strip()]
    queries = [q]
    stripped = ", ".join(
        p.replace("Thành phố ", "").replace("Tỉnh ", "").replace("Phường ", "").replace("Xã ", "").replace("Thị trấn ", "").strip()
        for p in parts
    )
    if stripped and stripped != q:
        queries.append(stripped)
    if len(parts) >= 2:
        queries.append(", ".join(parts[1:]))
    if len(parts) >= 3:
        queries.append(", ".join(parts[-2:]))

    for cand in queries:
        geo_url = (
            "https://nominatim.openstreetmap.org/search?"
            + urllib.parse.urlencode({"q": cand, "countrycodes": "vn", "format": "json", "limit": 1})
        )
        req = urllib.request.Request(geo_url, headers={"User-Agent": "NoteTeacherApp/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                arr = json.loads(r.read().decode("utf-8"))
                if arr:
                    return {
                        "lat": float(arr[0]["lat"]),
                        "lng": float(arr[0]["lon"]),
                        "display_name": arr[0].get("display_name", q),
                    }
        except Exception:
            continue

    raise HTTPException(404, f"Không tìm thấy vị trí: {q}")


@app.get("/api/route")
def get_route(
    origin: str = "",
    destination: str = "",
    origin_lat: Optional[float] = None,
    origin_lng: Optional[float] = None,
    address: str = "",
):
    """Tìm tọa độ điểm bắt đầu, điểm đến và tuyến đường ngắn nhất (OSRM)."""
    dest_query = (destination or address).strip()
    if not dest_query:
        raise HTTPException(400, "Chưa nhập địa chỉ điểm đến")

    if origin.strip():
        orig = _geocode_vn(origin)
    elif origin_lat is not None and origin_lng is not None:
        orig = {"lat": origin_lat, "lng": origin_lng, "display_name": "Vị trí GPS của bạn"}
    else:
        raise HTTPException(400, "Vui lòng nhập điểm bắt đầu hoặc lấy GPS")

    dest = _geocode_vn(dest_query)

    osrm_url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{orig['lng']},{orig['lat']};{dest['lng']},{dest['lat']}?overview=full&geometries=geojson&steps=true"
    )
    try:
        req = urllib.request.Request(osrm_url, headers={"User-Agent": "NoteTeacherApp/1.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            rdata = json.loads(r.read().decode("utf-8"))
    except Exception as e:
        raise HTTPException(502, f"Không tính được tuyến đường: {e}")

    routes = rdata.get("routes") or []
    if not routes:
        raise HTTPException(404, "Không tìm thấy đường đi phù hợp")

    best = routes[0]
    coords = [[c[1], c[0]] for c in best["geometry"]["coordinates"]]
    steps = []
    for leg in best.get("legs", []):
        for st in leg.get("steps", []):
            name = st.get("name") or ""
            dist = round(st.get("distance", 0))
            if name or dist > 20:
                steps.append({"name": name or "Đoạn đường không tên", "distance_m": dist})

    return {
        "origin": orig,
        "destination": dest,
        "distance_km": round(best["distance"] / 1000, 2),
        "duration_min": max(1, round(best["duration"] / 60)),
        "coordinates": coords,
        "steps": steps[:20],
    }


# ---------- Class Quizzes & Warm-up Game ----------
def _extract_upload_content(filename: str, raw_bytes: bytes, content_type: str = ""):
    ext = Path(filename or "").suffix.lower()
    ctype = (content_type or "").split(";")[0].strip().lower()
    if ext in (".txt", ".md", ".csv", ".json") or ctype.startswith("text/"):
        return {"text": raw_bytes.decode("utf-8", errors="ignore"), "inline": None}
    if ext == ".docx" or ctype == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(xml_bytes)
            texts = [el.text for el in root.iter() if el.tag.endswith("}t") and el.text]
            return {"text": " ".join(texts), "inline": None}
        except Exception as e:
            raise HTTPException(400, f"Không đọc được file .docx: {e}")
    mime_map = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".heic": "image/heic",
        ".heif": "image/heif",
    }
    supported_ctypes = {"application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp", "image/heic", "image/heif"}
    resolved_mime = mime_map.get(ext) or (ctype if ctype in supported_ctypes else "")
    if resolved_mime == "image/jpg":
        resolved_mime = "image/jpeg"
    if resolved_mime:
        return {
            "text": "",
            "inline": {"mime_type": resolved_mime, "data": base64.b64encode(raw_bytes).decode("ascii")},
        }
    raise HTTPException(400, "Định dạng file chưa hỗ trợ. Hãy dùng .txt, .md, .docx, .pdf hoặc ảnh (.png, .jpg, .heic).")


def _call_gemini_parts(
    parts: list,
    temperature: float = 0.4,
    max_tokens: int = 3000,
    json_mode: bool = False,
) -> str:
    api_key = _get_gemini_key()
    if not api_key:
        raise HTTPException(500, "Chưa cấu hình GEMINI_API_KEY")

    models_to_try = [
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-3-flash-preview",
        "gemini-pro-latest",
        "gemma-4-31b-it",
        "gemma-4-26b-a4b-it",
    ]
    last_err = "Không kết nối được AI"
    for model_name in models_to_try:
        if model_name.startswith("gemma") and any("inline_data" in p for p in parts):
            continue
        gen_cfg = {"temperature": temperature, "maxOutputTokens": max_tokens}
        if json_mode and not model_name.startswith("gemma"):
            gen_cfg["responseMimeType"] = "application/json"
        payload = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": gen_cfg,
        }
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=75) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            cands = data.get("candidates") or []
            if cands:
                out_parts = cands[0].get("content", {}).get("parts") or []
                txt = "".join(p.get("text", "") for p in out_parts).strip()
                if txt:
                    return txt
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            if e.code in (429, 503):
                last_err = f"Máy chủ AI đang quá tải tạm thời ({e.code}). Vui lòng bấm tạo lại sau vài giây."
                time.sleep(1.5)
                continue
            last_err = f"Lỗi Gemini API ({e.code}): {err_body[:180]}"
            if e.code in (404, 500, 502, 504):
                continue
            raise HTTPException(502, last_err)
        except Exception as e:
            last_err = f"Không kết nối được Gemini API: {e}"
            continue
    raise HTTPException(503, last_err)


@app.get("/api/materials")
def list_materials(class_id: int, subject: str = ""):
    with db() as c:
        cols = "id, class_id, subject, title, file_name, mime_type, file_size, (extracted_text IS NOT NULL AND extracted_text != '') AS has_text, (file_b64 IS NOT NULL AND file_b64 != '') AS has_file, created_at"
        if subject.strip():
            rows = c.execute(
                f"SELECT {cols} FROM materials WHERE class_id=%s AND subject=%s ORDER BY id DESC",
                (class_id, subject.strip()),
            ).fetchall()
        else:
            rows = c.execute(
                f"SELECT {cols} FROM materials WHERE class_id=%s ORDER BY id DESC",
                (class_id,),
            ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["has_text"] = bool(d.get("has_text"))
        d["has_file"] = bool(d.get("has_file"))
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out.append(d)
    return out


def _save_material_record(c, class_id: int, subject: str, title: str, file_name: str, mime_type: str, file_size: int, extracted_text: str, file_b64: str) -> int:
    if file_name:
        existing = c.execute(
            "SELECT id FROM materials WHERE class_id=%s AND subject=%s AND file_name=%s AND file_size=%s LIMIT 1",
            (class_id, subject[:80], file_name[:255], file_size),
        ).fetchone()
        if existing:
            return existing["id"]
    cur = c.execute(
        """
        INSERT INTO materials(class_id, subject, title, file_name, mime_type, file_size, extracted_text, file_b64)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s)
        """,
        (class_id, subject[:80], title[:200], file_name[:255], mime_type[:100], file_size, extracted_text[:50000], file_b64),
    )
    return cur.lastrowid


@app.post("/api/materials", status_code=201)
async def upload_materials(
    class_id: int = Form(...),
    subject: str = Form("Chung"),
    title: str = Form(""),
    raw_text: str = Form(""),
    files: List[UploadFile] = File(default=[]),
):
    with db() as c:
        cls = c.execute("SELECT id, name, subject FROM classes WHERE id=%s", (class_id,)).fetchone()
        if not cls:
            raise HTTPException(404, "Lớp học không tồn tại")

    clean_subject = subject.strip() or cls["subject"] or "Chung"
    all_files = [f for f in (files or []) if f and f.filename]
    saved_items = []

    if not all_files and not raw_text.strip():
        raise HTTPException(400, "Vui lòng chọn file/ảnh hoặc nhập nội dung tài liệu.")

    for f in all_files:
        raw_bytes = await f.read()
        if len(raw_bytes) > 8 * 1024 * 1024:
            raise HTTPException(400, f"File {f.filename} quá lớn (tối đa 8MB)")
        parsed = _extract_upload_content(f.filename, raw_bytes, f.content_type or "")
        ext_txt = parsed["text"] or ""
        inline = parsed["inline"]
        mime = inline["mime_type"] if inline else (f.content_type or "text/plain")
        b64 = inline["data"] if inline else ""
        mat_title = title.strip() or Path(f.filename).stem
        with db() as c:
            mid = _save_material_record(c, class_id, clean_subject, mat_title, f.filename, mime, len(raw_bytes), ext_txt, b64)
        saved_items.append({"id": mid, "title": mat_title, "file_name": f.filename})

    if raw_text.strip() and not all_files:
        mat_title = title.strip() or f"Tài liệu {clean_subject}"
        with db() as c:
            mid = _save_material_record(c, class_id, clean_subject, mat_title, "", "text/plain", len(raw_text.encode("utf-8")), raw_text.strip(), "")
        saved_items.append({"id": mid, "title": mat_title, "file_name": ""})

    return {"saved": saved_items}


@app.delete("/api/materials/{material_id}", status_code=204)
def delete_material(material_id: int):
    with db() as c:
        c.execute("DELETE FROM materials WHERE id=%s", (material_id,))


@app.get("/api/quizzes")
def list_quizzes(class_id: int, subject: str = ""):
    with db() as c:
        cols = "id, class_id, subject, title, mode, target_date, time_limit_min, source_name, (source_text IS NOT NULL AND source_text != '') AS has_source, quiz_json, created_at"
        if subject.strip():
            rows = c.execute(
                f"SELECT {cols} FROM quizzes WHERE class_id=%s AND subject=%s ORDER BY id DESC",
                (class_id, subject.strip()),
            ).fetchall()
        else:
            rows = c.execute(
                f"SELECT {cols} FROM quizzes WHERE class_id=%s ORDER BY id DESC",
                (class_id,),
            ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["has_source"] = bool(d.get("has_source"))
        try:
            d["quiz"] = json.loads(d.pop("quiz_json"))
        except Exception:
            d["quiz"] = {"mcq": [], "tf": [], "essay": []}
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out.append(d)
    return out


@app.post("/api/quizzes/generate", status_code=201)
async def generate_quiz(
    class_id: int = Form(...),
    subject: str = Form(""),
    title: str = Form(""),
    mode: str = Form("exam"),          # "exam" | "quiz"
    target_date: str = Form(""),       # YYYY-MM-DD
    scope: str = Form("custom"),       # "full" | "custom"
    time_limit_min: int = Form(45),
    custom_prompt: str = Form(""),
    raw_text: str = Form(""),
    reuse_quiz_id: Optional[int] = Form(None),
    material_id: Optional[int] = Form(None),
    mcq_count: int = Form(10),
    tf_count: int = Form(4),
    essay_count: int = Form(2),
    random_new: bool = Form(True),
    files: List[UploadFile] = File(default=[]),
    file: Optional[UploadFile] = File(None),
):
    with db() as c:
        cls = c.execute("SELECT id, name, subject FROM classes WHERE id=%s", (class_id,)).fetchone()
        if not cls:
            raise HTTPException(404, "Lớp học không tồn tại")

        reused_questions = []
        reused_source_name = ""
        reused_source_text = ""
        reused_inline = None
        if material_id:
            mat = c.execute(
                "SELECT title, file_name, mime_type, extracted_text, file_b64 FROM materials WHERE id=%s AND class_id=%s",
                (material_id, class_id),
            ).fetchone()
            if not mat:
                raise HTTPException(404, "Không tìm thấy tài liệu trong kho")
            reused_source_name = mat.get("file_name") or mat.get("title") or ""
            reused_source_text = mat.get("extracted_text") or ""
            if mat.get("file_b64") and mat.get("mime_type"):
                reused_inline = {"mime_type": mat["mime_type"], "data": mat["file_b64"]}
            siblings = c.execute(
                "SELECT quiz_json FROM quizzes WHERE class_id=%s AND source_name=%s AND source_name != '' ORDER BY id DESC LIMIT 15",
                (class_id, reused_source_name),
            ).fetchall()
            for sb in siblings:
                try:
                    qj = json.loads(sb.get("quiz_json") or "{}")
                    for k in ("mcq", "tf", "essay"):
                        for it in qj.get(k) or []:
                            if it.get("q"):
                                reused_questions.append(it["q"])
                except Exception:
                    pass
        elif reuse_quiz_id:
            prev = c.execute(
                "SELECT source_name, source_text, quiz_json FROM quizzes WHERE id=%s AND class_id=%s",
                (reuse_quiz_id, class_id),
            ).fetchone()
            if not prev or not (prev.get("source_text") or "").strip():
                raise HTTPException(404, "Không tìm thấy nội dung file gốc để dùng lại")
            reused_source_name = prev.get("source_name") or ""
            reused_source_text = prev.get("source_text") or ""
            # Collect existing questions from this deck (and any siblings from the same source_name)
            siblings = c.execute(
                "SELECT quiz_json FROM quizzes WHERE class_id=%s AND (id=%s OR (source_name=%s AND source_name != '')) ORDER BY id DESC LIMIT 15",
                (class_id, reuse_quiz_id, reused_source_name),
            ).fetchall()
            for sb in siblings:
                try:
                    qj = json.loads(sb.get("quiz_json") or "{}")
                    for k in ("mcq", "tf", "essay"):
                        for it in qj.get(k) or []:
                            if it.get("q"):
                                reused_questions.append(it["q"])
                except Exception:
                    pass

    all_files = [f for f in (files or []) if f and f.filename]
    if file and file.filename:
        all_files.append(file)

    source_names = [reused_source_name] if reused_source_name else []
    extracted_text = raw_text.strip()
    if reused_source_text:
        extracted_text = (reused_source_text + ("\n\n" + extracted_text if extracted_text else "")).strip()
    inline_parts = [reused_inline] if reused_inline else []
    clean_subject_pre = subject.strip() or cls["subject"] or "Chung"

    for f in all_files:
        source_names.append(f.filename)
        raw_bytes = await f.read()
        if len(raw_bytes) > 8 * 1024 * 1024:
            raise HTTPException(400, f"File {f.filename} quá lớn (tối đa 8MB)")
        parsed = _extract_upload_content(f.filename, raw_bytes, f.content_type or "")
        if parsed["text"]:
            extracted_text = (extracted_text + f"\n\n--- FILE: {f.filename} ---\n" + parsed["text"]).strip()
        if parsed["inline"]:
            inline_parts.append(parsed["inline"])
        # Auto-save uploaded file into materials library for reuse
        with db() as c:
            mime = parsed["inline"]["mime_type"] if parsed["inline"] else (f.content_type or "text/plain")
            b64 = parsed["inline"]["data"] if parsed["inline"] else ""
            _save_material_record(
                c,
                class_id,
                clean_subject_pre,
                Path(f.filename).stem,
                f.filename,
                mime,
                len(raw_bytes),
                parsed["text"] or "",
                b64,
            )

    if not extracted_text and not inline_parts:
        raise HTTPException(400, "Vui lòng kéo thả file/ảnh đề bài, chọn lại file cũ hoặc dán nội dung đề.")

    source_name = ", ".join([s for s in source_names if s])
    clean_subject = subject.strip() or cls["subject"] or "Chung"
    clean_mode = "quiz" if mode == "quiz" else "exam"
    clean_target_date = target_date.strip() or date.today().isoformat()
    clean_scope = "full" if scope == "full" else "custom"
    clean_time = max(0, min(180, time_limit_min))
    quiz_title = title.strip() or (Path(source_names[0]).stem if source_names else f"Bộ đề {clean_subject} - {cls['name']}")

    mcq_n = max(0, min(100, mcq_count))
    tf_n = max(0, min(50, tf_count))
    essay_n = max(0, min(30, essay_count))

    if clean_mode == "exam":
        mode_desc = (
            "Đây là ĐỀ KIỂM TRA / ĐỀ THI chính thức theo đúng form đề bài được cung cấp. "
            "Hãy giữ đúng tinh thần, cấu trúc, số liệu và mức độ câu hỏi như đề gốc."
        )
    else:
        mode_desc = (
            "Đây là BỘ QUIZ TRÒ CHƠI CUTE ÔN TẬP (vừa học vừa chơi) dựa trên kiến thức/từ vựng từ tài liệu hoặc ảnh được cung cấp. "
            "Hãy đặt câu hỏi ngắn gọn, sinh động, vui vẻ, dễ nhớ (phù hợp cả học thuộc từ vựng tiếng Anh, công thức, kiến thức nhanh)."
        )

    if clean_scope == "full":
        if clean_mode == "exam":
            count_desc = (
                "CHẾ ĐỘ FULL THEO TÀI LIỆU/ẢNH: Hãy trích xuất / tạo ĐẦY ĐỦ TẤT CẢ các câu hỏi có trong tài liệu hoặc ảnh đã tải lên "
                "(phân loại vào 3 mảng mcq, tf, essay tương ứng; mỗi câu trong tf giữ đủ 4 ý a, b, c, d; không bỏ sót mục nào)."
            )
        else:
            count_desc = (
                "CHẾ ĐỘ FULL THEO TÀI LIỆU/ẢNH: Hãy trích xuất / tạo ĐẦY ĐỦ TẤT CẢ các câu hỏi hoặc toàn bộ từ vựng/kiến thức có trong tài liệu hoặc ảnh đã tải lên "
                "(phân loại vào 3 mảng mcq, tf, essay tương ứng; không bỏ sót mục nào)."
            )
    else:
        if clean_mode == "exam":
            count_desc = (
                f"Số lượng yêu cầu: {mcq_n} câu trắc nghiệm (mcq, answer là chỉ số 0..3), "
                f"{tf_n} câu đúng/sai (MỖI phần tử trong mảng tf BẮT BUỘC phải có 'items' gồm ĐỦ 4 ý a, b, c, d), "
                f"{essay_n} câu tự luận (essay)."
            )
        else:
            count_desc = (
                f"Số lượng yêu cầu: {mcq_n} câu trắc nghiệm (mcq, answer là chỉ số 0..3), "
                f"{tf_n} câu đúng/sai độc lập (tf, mỗi phần tử gồm q, answer true/false, explain), {essay_n} câu tự luận (essay)."
            )

    user_req = f"\nYÊU CẦU RIÊNG CỦA GIÁO VIÊN: {custom_prompt.strip()}\n" if custom_prompt.strip() else ""
    avoid_dup = ""
    if reused_questions:
        listed = "\n".join(f"- {q}" for q in reused_questions[:120])
        avoid_dup = (
            "\nLƯU Ý QUAN TRỌNG (DÙNG LẠI TÀI LIỆU CŨ ĐỂ TẠO ĐỀ MỚI): "
            "Hãy chọn lọc hoặc biên soạn các câu hỏi MỚI KHÁC HOÀN TOÀN với những câu đã tạo trước đây bên dưới:\n"
            f"{listed}\n"
        )
    if random_new and clean_scope == "custom":
        seed_num = random.randint(1000, 9999)
        avoid_dup += (
            f"\nCHẾ ĐỘ RANDOM CÂU MỚI (Mã ngẫu nhiên #{seed_num}): "
            "Hãy bốc NGẪU NHIÊN các câu hỏi từ nhiều phần/vị trí khác nhau trong tài liệu (đầu, giữa, cuối), "
            "tuyệt đối không chỉ lấy tuần tự các câu đầu tiên, để mỗi lần tạo đề là một bộ câu hỏi mới mẻ, không lặp lại.\n"
        )

    if clean_mode == "exam":
        tf_schema = (
            '  "tf": [\n'
            '    {"q": "Đề bài chung của câu Đúng/Sai?", "items": [\n'
            '      {"label": "a", "text": "Mệnh đề ý a", "answer": true, "explain": "Giải thích ý a"},\n'
            '      {"label": "b", "text": "Mệnh đề ý b", "answer": false, "explain": "Giải thích ý b"},\n'
            '      {"label": "c", "text": "Mệnh đề ý c", "answer": true, "explain": "Giải thích ý c"},\n'
            '      {"label": "d", "text": "Mệnh đề ý d", "answer": false, "explain": "Giải thích ý d"}\n'
            '    ]}\n'
            "  ],\n"
        )
        tf_note = (
            "QUAN TRỌNG: Trong đề thi, MỖI phần tử trong mảng 'tf' BẮT BUỘC phải là 1 câu hỏi gồm trường 'items' chứa ĐỦ 4 ý 'a', 'b', 'c', 'd' (chuẩn đề thi mới). "
            "Tuyệt đối KHÔNG trả về phần tử 'tf' chỉ có 1 ý hoặc thiếu 'items'. Nếu đề gốc thiếu ý, hãy biên soạn thêm cho đủ 4 ý a, b, c, d cùng chủ đề. "
        )
    else:
        tf_schema = (
            '  "tf": [\n'
            '    {"q": "Nhận định Đúng/Sai ngắn gọn?", "answer": true, "explain": "Giải thích ngắn gọn"}\n'
            "  ],\n"
        )
        tf_note = "Lưu ý: mỗi phần tử trong 'tf' là ĐÚNG 1 câu nhận định Đúng/Sai độc lập (chỉ gồm q, answer, explain; KHÔNG chia thành 4 ý a, b, c, d). "

    prompt = (
        f"Bạn là trợ lý giáo viên/gia sư cho lớp '{cls['name']}' (môn: {clean_subject}). "
        f"{mode_desc}{user_req}{avoid_dup}\n"
        "CHỈ TRẢ VỀ JSON THUẦN HỢP LỆ (không markdown, không ```json, không lời giải thích ngoài JSON) theo cấu trúc sau:\n"
        "{\n"
        '  "mcq": [\n'
        '    {"q": "Câu hỏi trắc nghiệm?", "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"], "answer": 0, "explain": "Giải thích ngắn gọn"}\n'
        "  ],\n"
        f"{tf_schema}"
        '  "essay": [\n'
        '    {"q": "Câu hỏi tự luận?", "sample_answer": "Hướng dẫn giải / đáp án gợi ý chi tiết"}\n'
        "  ]\n"
        "}\n"
        f"{tf_note}"
        f"{count_desc}\n"
    )
    if extracted_text:
        prompt += f"\nNỘI DUNG TÀI LIỆU / ĐỀ BÀI:\n{extracted_text[:24000]}"

    parts = [{"text": prompt}]
    for ip in inline_parts:
        parts.append({"inline_data": ip})

    ai_raw = _call_gemini_parts(
        parts,
        temperature=0.65 if (random_new and clean_scope == "custom") else 0.35,
        max_tokens=8192,
        json_mode=True,
    )
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", ai_raw.strip(), flags=re.IGNORECASE | re.DOTALL)
    m = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
    if not m:
        raise HTTPException(502, "AI trả về định dạng chưa hợp lệ, vui lòng thử tạo lại.")
    try:
        quiz_obj = json.loads(m.group(0))
    except json.JSONDecodeError:
        raise HTTPException(502, "Không phân tích được JSON bộ đề từ AI, vui lòng thử lại.")

    raw_mcq = quiz_obj.get("mcq") if isinstance(quiz_obj.get("mcq"), list) else []
    raw_tf = quiz_obj.get("tf") if isinstance(quiz_obj.get("tf"), list) else []
    raw_essay = quiz_obj.get("essay") if isinstance(quiz_obj.get("essay"), list) else []

    if clean_mode == "quiz":
        flat_tf = []
        for item in raw_tf:
            if not isinstance(item, dict):
                continue
            if isinstance(item.get("items"), list) and item["items"]:
                stem = (item.get("q") or "").strip()
                for sub in item["items"]:
                    if isinstance(sub, dict):
                        text = (sub.get("text") or "").strip()
                        flat_tf.append({
                            "q": f"{stem} — {text}".strip(" —") if stem else text,
                            "answer": bool(sub.get("answer")),
                            "explain": sub.get("explain") or "",
                        })
            else:
                flat_tf.append({
                    "q": (item.get("q") or "").strip(),
                    "answer": bool(item.get("answer")),
                    "explain": item.get("explain") or "",
                })
        raw_tf = flat_tf

    if clean_scope == "custom":
        raw_mcq = raw_mcq[:mcq_n]
        raw_tf = raw_tf[:tf_n]
        raw_essay = raw_essay[:essay_n]

    normalized = {
        "mcq": raw_mcq,
        "tf": raw_tf,
        "essay": raw_essay,
    }

    with db() as c:
        cur = c.execute(
            "INSERT INTO quizzes(class_id, subject, title, mode, target_date, time_limit_min, source_name, source_text, quiz_json) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (class_id, clean_subject[:80], quiz_title, clean_mode, clean_target_date[:10], clean_time, source_name[:255], extracted_text[:50000], json.dumps(normalized, ensure_ascii=False)),
        )
        qid = cur.lastrowid

    return {
        "id": qid,
        "class_id": class_id,
        "subject": clean_subject,
        "title": quiz_title,
        "mode": clean_mode,
        "target_date": clean_target_date,
        "time_limit_min": clean_time,
        "source_name": source_name,
        "has_source": bool(extracted_text),
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "quiz": normalized,
    }


@app.delete("/api/quizzes/{quiz_id}", status_code=204)
def delete_quiz(quiz_id: int):
    with db() as c:
        c.execute("DELETE FROM quizzes WHERE id=%s", (quiz_id,))


class AttemptIn(BaseModel):
    quiz_id: int
    class_id: int
    subject: str = "Chung"
    player_name: str = "Học sinh"
    quiz_title: str = Field(min_length=1, max_length=200)
    mode: str = Field("exam", pattern=r"^(exam|game)$")
    xp: int = Field(0, ge=0)
    correct_count: int = Field(0, ge=0)
    total_count: int = Field(0, ge=0)
    score_text: str = ""
    duration_sec: int = Field(0, ge=0)
    analysis_json: str = ""


@app.get("/api/quiz-attempts")
def list_quiz_attempts(class_id: int, subject: str = ""):
    with db() as c:
        if subject.strip():
            rows = c.execute(
                "SELECT * FROM quiz_attempts WHERE class_id=%s AND subject=%s ORDER BY id DESC LIMIT 100",
                (class_id, subject.strip()),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT * FROM quiz_attempts WHERE class_id=%s ORDER BY id DESC LIMIT 100",
                (class_id,),
            ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out.append(d)
    return out


@app.get("/api/quiz-leaderboard")
def quiz_leaderboard(quiz_id: int):
    with db() as c:
        rows = c.execute(
            """
            SELECT id, player_name, xp, correct_count, total_count, score_text, duration_sec, created_at
            FROM quiz_attempts
            WHERE quiz_id=%s AND mode='game'
            ORDER BY xp DESC, correct_count DESC, duration_sec ASC, id DESC
            LIMIT 15
            """,
            (quiz_id,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        if d.get("created_at"):
            d["created_at"] = str(d["created_at"])
        out.append(d)
    return out


@app.post("/api/quiz-attempts", status_code=201)
def create_quiz_attempt(body: AttemptIn):
    with db() as c:
        cur = c.execute(
            """
            INSERT INTO quiz_attempts(quiz_id, class_id, subject, player_name, quiz_title, mode, xp, correct_count, total_count, score_text, duration_sec, analysis_json)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                body.quiz_id,
                body.class_id,
                body.subject[:80],
                (body.player_name.strip() or "Học sinh")[:100],
                body.quiz_title,
                body.mode,
                body.xp,
                body.correct_count,
                body.total_count,
                body.score_text,
                body.duration_sec,
                body.analysis_json,
            ),
        )
        return {"id": cur.lastrowid}


@app.delete("/api/quiz-attempts/{attempt_id}", status_code=204)
def delete_quiz_attempt(attempt_id: int):
    with db() as c:
        c.execute("DELETE FROM quiz_attempts WHERE id=%s", (attempt_id,))


@app.middleware("http")
async def add_no_cache_headers(request: Request, call_next):
    response = await call_next(request)
    p = request.url.path
    if p == "/" or p.endswith((".html", ".js", ".css")):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    return response


app.mount("/", StaticFiles(directory=BASE / "static", html=True), name="static")
