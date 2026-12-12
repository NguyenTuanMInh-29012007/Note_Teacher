import calendar
import json
import os
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).parent
DB_PATH = BASE / "tutor.db"
app = FastAPI(title="Note Teacher - Sổ gia sư")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DAY_NAMES = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"]


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    with db() as c:
        c.executescript((BASE / "schema.sql").read_text(encoding="utf-8"))
        # Safe migrations for older tutor.db files
        cols = {r["name"] for r in c.execute("PRAGMA table_info(classes)").fetchall()}
        if "student_id" not in cols:
            c.execute("ALTER TABLE classes ADD COLUMN student_id INTEGER REFERENCES students(id) ON DELETE SET NULL")
        if "color" not in cols:
            c.execute("ALTER TABLE classes ADD COLUMN color TEXT DEFAULT '#0D9488'")
        if "address" not in cols:
            c.execute("ALTER TABLE classes ADD COLUMN address TEXT DEFAULT ''")

        # Check if sessions table still has old CHECK constraint without 'scheduled'
        row = c.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='sessions'").fetchone()
        if row and "'scheduled'" not in (row["sql"] or ""):
            c.executescript(
                """
                PRAGMA foreign_keys = OFF;
                CREATE TABLE sessions_new(
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                  date TEXT NOT NULL,
                  start_time TEXT NOT NULL,
                  end_time TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'done' CHECK(status IN ('scheduled','done','makeup','absent')),
                  note TEXT DEFAULT ''
                );
                INSERT INTO sessions_new SELECT id, class_id, date, start_time, end_time, status, note FROM sessions;
                DROP TABLE sessions;
                ALTER TABLE sessions_new RENAME TO sessions;
                CREATE INDEX IF NOT EXISTS idx_sessions_class_date ON sessions(class_id, date);
                CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date);
                PRAGMA foreign_keys = ON;
                """
            )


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
    generate_month: str = ""  # YYYY-MM, optional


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
    # Python weekday(): Mon=0..Sun=6 -> our day_of_week: Sun=0, Mon=1..Sat=6
    return (py_wd + 1) % 7


def _generate_sessions_for_month(conn, class_id: int, slots: List[ScheduleSlot], target_month: str) -> int:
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
            exists = conn.execute(
                "SELECT 1 FROM sessions WHERE class_id=? AND date=? AND start_time=?",
                (class_id, d_str, slot.start_time),
            ).fetchone()
            if not exists:
                conn.execute(
                    "INSERT INTO sessions(class_id, date, start_time, end_time, status, note) VALUES(?,?,?,?,?,?)",
                    (class_id, d_str, slot.start_time, slot.end_time, "scheduled", "Lịch học cố định"),
                )
                created += 1
    return created


def _validate_slots(slots: List[ScheduleSlot]):
    for s in slots:
        if s.end_time <= s.start_time:
            raise HTTPException(422, "Giờ kết thúc lịch dạy phải sau giờ bắt đầu")


SUMMARY_SQL = """
SELECT c.*,
  COALESCE(st.name, '') AS linked_student_name,
  COALESCE(st.parent_name, '') AS parent_name,
  COALESCE(st.parent_phone, '') AS parent_phone,
  COALESCE(SUM(CASE WHEN s.status IN ('done','makeup') THEN 1 END), 0) AS taught,
  COALESCE(SUM(CASE WHEN s.status = 'absent' THEN 1 END), 0) AS absent,
  COALESCE(SUM(CASE WHEN s.status = 'scheduled' THEN 1 END), 0) AS scheduled_count,
  COALESCE(SUM(CASE WHEN s.status IN ('done','makeup') THEN
    (strftime('%s', s.date || ' ' || s.end_time) - strftime('%s', s.date || ' ' || s.start_time)) / 3600.0
  END), 0) AS hours
FROM classes c
LEFT JOIN students st ON st.id = c.student_id
LEFT JOIN sessions s ON s.class_id = c.id AND s.date LIKE ?
GROUP BY c.id
ORDER BY c.name
"""


# ---------- Students CRUD ----------
@app.get("/api/students")
def list_students():
    with db() as c:
        rows = c.execute(
            """
            SELECT st.*, COUNT(c.id) AS class_count
            FROM students st
            LEFT JOIN classes c ON c.student_id = st.id
            GROUP BY st.id
            ORDER BY st.name
            """
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/students", status_code=201)
def create_student(body: StudentIn):
    with db() as c:
        cur = c.execute(
            """
            INSERT INTO students(name, grade, phone, parent_name, parent_phone, address, note)
            VALUES(?,?,?,?,?,?,?)
            """,
            (body.name, body.grade, body.phone, body.parent_name, body.parent_phone, body.address, body.note),
        )
    return {"id": cur.lastrowid}


@app.put("/api/students/{student_id}")
def update_student(student_id: int, body: StudentIn):
    with db() as c:
        cur = c.execute(
            """
            UPDATE students
            SET name=?, grade=?, phone=?, parent_name=?, parent_phone=?, address=?, note=?
            WHERE id=?
            """,
            (body.name, body.grade, body.phone, body.parent_name, body.parent_phone, body.address, body.note, student_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(404, "Học sinh không tồn tại")
        # Keep class display student synced if linked
        c.execute("UPDATE classes SET student=? WHERE student_id=?", (body.name, student_id))
    return {"ok": True}


@app.delete("/api/students/{student_id}", status_code=204)
def delete_student(student_id: int):
    with db() as c:
        c.execute("DELETE FROM students WHERE id = ?", (student_id,))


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
            for p in c.execute("SELECT class_id, is_paid, paid_at FROM payments WHERE month=?", (month,)).fetchall():
                pay_rows[p["class_id"]] = {"is_paid": bool(p["is_paid"]), "paid_at": p["paid_at"]}

    sched_by_class = {}
    for sr in sched_rows:
        sched_by_class.setdefault(sr["class_id"], []).append(dict(sr))

    out = []
    for r in rows:
        d = dict(r)
        if d["linked_student_name"] and not d["student"]:
            d["student"] = d["linked_student_name"]
        d["hours"] = round(d["hours"], 2)
        d["income"] = d["taught"] * d["fee"]
        d["schedules"] = sched_by_class.get(d["id"], [])
        pay = pay_rows.get(d["id"], {"is_paid": False, "paid_at": ""})
        d["is_paid"] = pay["is_paid"]
        d["paid_at"] = pay["paid_at"]
        out.append(d)
    return out


@app.post("/api/classes", status_code=201)
def create_class(body: ClassIn):
    _validate_slots(body.schedules)
    with db() as c:
        student_name = body.student
        if body.student_id:
            st = c.execute("SELECT name FROM students WHERE id=?", (body.student_id,)).fetchone()
            if st and not student_name:
                student_name = st["name"]

        cur = c.execute(
            "INSERT INTO classes(name, student_id, student, subject, fee, color, address, note) VALUES(?,?,?,?,?,?,?,?)",
            (body.name, body.student_id, student_name, body.subject, body.fee, body.color, body.address, body.note),
        )
        class_id = cur.lastrowid

        for s in body.schedules:
            c.execute(
                "INSERT INTO schedules(class_id, day_of_week, start_time, end_time) VALUES(?,?,?,?)",
                (class_id, s.day_of_week, s.start_time, s.end_time),
            )

        target_month = body.generate_month or date.today().strftime("%Y-%m")
        created_sessions = _generate_sessions_for_month(c, class_id, body.schedules, target_month)

        if body.schedules:
            sched_text = ", ".join(
                f"{DAY_NAMES[s.day_of_week]} ({s.start_time}–{s.end_time})" for s in body.schedules
            )
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(?,?,?,?)",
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
        exists = c.execute("SELECT id FROM classes WHERE id=?", (class_id,)).fetchone()
        if not exists:
            raise HTTPException(404, "Lớp không tồn tại")

        student_name = body.student
        if body.student_id:
            st = c.execute("SELECT name FROM students WHERE id=?", (body.student_id,)).fetchone()
            if st and not student_name:
                student_name = st["name"]

        c.execute(
            """
            UPDATE classes
            SET name=?, student_id=?, student=?, subject=?, fee=?, color=?, address=?, note=?
            WHERE id=?
            """,
            (body.name, body.student_id, student_name, body.subject, body.fee, body.color, body.address, body.note, class_id),
        )
        c.execute("DELETE FROM schedules WHERE class_id=?", (class_id,))
        for s in body.schedules:
            c.execute(
                "INSERT INTO schedules(class_id, day_of_week, start_time, end_time) VALUES(?,?,?,?)",
                (class_id, s.day_of_week, s.start_time, s.end_time),
            )

        created_sessions = 0
        if body.schedules and body.generate_month:
            # Remove future un-taught scheduled sessions before regenerating
            today_str = date.today().isoformat()
            c.execute(
                "DELETE FROM sessions WHERE class_id=? AND status='scheduled' AND date>=? AND date LIKE ?",
                (class_id, today_str, body.generate_month + "%"),
            )
            created_sessions = _generate_sessions_for_month(c, class_id, body.schedules, body.generate_month)
            sched_text = ", ".join(
                f"{DAY_NAMES[s.day_of_week]} ({s.start_time}–{s.end_time})" for s in body.schedules
            )
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(?,?,?,?)",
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
        c.execute("DELETE FROM classes WHERE id = ?", (class_id,))


@app.post("/api/classes/{class_id}/generate-sessions")
def generate_class_sessions(class_id: int, month: str = ""):
    target_month = month or date.today().strftime("%Y-%m")
    with db() as c:
        cls = c.execute("SELECT name FROM classes WHERE id=?", (class_id,)).fetchone()
        if not cls:
            raise HTTPException(404, "Lớp không tồn tại")
        rows = c.execute("SELECT day_of_week, start_time, end_time FROM schedules WHERE class_id=?", (class_id,)).fetchall()
        slots = [ScheduleSlot(**dict(r)) for r in rows]
        if not slots:
            raise HTTPException(400, "Lớp chưa có lịch dạy cố định")
        created = _generate_sessions_for_month(c, class_id, slots, target_month)
        if created > 0:
            c.execute(
                "INSERT INTO notifications(class_id, title, message, type) VALUES(?,?,?,?)",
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
                WHERE s.class_id = ? AND s.date LIKE ?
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
                WHERE s.date LIKE ?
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
                "INSERT INTO sessions(class_id, date, start_time, end_time, status, note) VALUES(?,?,?,?,?,?)",
                (body.class_id, body.date, body.start_time, body.end_time, body.status, body.note),
            )
            if body.status == "scheduled":
                cls = c.execute("SELECT name FROM classes WHERE id=?", (body.class_id,)).fetchone()
                if cls:
                    c.execute(
                        "INSERT INTO notifications(class_id, title, message, type) VALUES(?,?,?,?)",
                        (
                            body.class_id,
                            f"Lịch dạy mới: {cls['name']}",
                            f"Buổi học ngày {body.date} lúc {body.start_time}–{body.end_time}.",
                            "schedule",
                        ),
                    )
    except sqlite3.IntegrityError:
        raise HTTPException(404, "Lớp không tồn tại")
    return {"id": cur.lastrowid}


@app.put("/api/sessions/{session_id}")
def update_session(session_id: int, body: SessionUpdate):
    with db() as c:
        row = c.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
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
            "UPDATE sessions SET date=?, start_time=?, end_time=?, status=?, note=? WHERE id=?",
            (new_date, new_start, new_end, new_status, new_note, session_id),
        )
    return {"ok": True}


@app.delete("/api/sessions/{session_id}", status_code=204)
def delete_session(session_id: int):
    with db() as c:
        c.execute("DELETE FROM sessions WHERE id = ?", (session_id,))


# ---------- Payments ----------
@app.post("/api/payments")
def toggle_payment(body: PaymentToggle):
    with db() as c:
        paid_at = datetime.now().strftime("%Y-%m-%d %H:%M") if body.is_paid else ""
        c.execute(
            """
            INSERT INTO payments(class_id, month, is_paid, paid_at) VALUES(?,?,?,?)
            ON CONFLICT(class_id, month) DO UPDATE SET is_paid=excluded.is_paid, paid_at=excluded.paid_at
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
            WHERE s.status = 'scheduled' AND s.date IN (?, ?)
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

    return {
        "reminders": reminders,
        "notifications": [dict(r) for r in stored],
    }


@app.post("/api/notifications/read-all")
def mark_all_notifications_read():
    with db() as c:
        c.execute("UPDATE notifications SET is_read = 1")
    return {"ok": True}


@app.post("/api/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int):
    with db() as c:
        c.execute("UPDATE notifications SET is_read = 1 WHERE id = ?", (notif_id,))
    return {"ok": True}


@app.delete("/api/notifications/{notif_id}", status_code=204)
def delete_notification(notif_id: int):
    with db() as c:
        c.execute("DELETE FROM notifications WHERE id = ?", (notif_id,))


# ---------- AI Chatbot ----------
def _get_gemini_key() -> str:
    env_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_key:
        return env_key
    env_file = BASE / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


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
            WHERE s.date IN (?, ?)
            ORDER BY s.date ASC, s.start_time ASC
            """,
            (today_str, tomorrow_str),
        ).fetchall()
        month_sessions = c.execute(
            """
            SELECT s.date, s.start_time, s.end_time, s.status, s.note, c.id AS class_id, c.name AS class_name
            FROM sessions s JOIN classes c ON c.id = s.class_id
            WHERE s.date LIKE ?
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

    # Support direct "lat, lng" input
    if "," in q:
        segs = [s.strip() for s in q.split(",")]
        if len(segs) == 2:
            try:
                return {"lat": float(segs[0]), "lng": float(segs[1]), "display_name": q}
            except ValueError:
                pass

    parts = [p.strip() for p in q.split(",") if p.strip()]
    queries = [q]
    # Also try stripping Vietnamese prefixes like "Phường ", "Xã ", "Thành phố ", "Tỉnh "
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


app.mount("/", StaticFiles(directory=BASE / "static", html=True), name="static")
