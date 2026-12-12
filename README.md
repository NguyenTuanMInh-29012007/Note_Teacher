# Sổ gia sư

Điểm danh buổi học, ghi chú và tổng hợp riêng từng lớp (số buổi, giờ dạy, học phí theo tháng).

## Chạy
```
pip install -r requirements.txt
uvicorn main:app --reload
```
Mở http://127.0.0.1:8000 (điện thoại cùng Wi-Fi: chạy thêm `--host 0.0.0.0`).
Dữ liệu lưu trong file `tutor.db` (SQLite), tạo tự động từ `schema.sql`. Sao lưu = copy file này.

## Cấu trúc
- `schema.sql` – bảng classes, sessions
- `main.py` – FastAPI (API + phục vụ giao diện)
- `static/` – index.html, style.css, app.js
