const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const STATUS = {
  scheduled: "Sắp dạy",
  done: "Đã dạy",
  makeup: "Dạy bù",
  absent: "Học sinh nghỉ",
};
const DAYS = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];

let state = {
  classes: [],
  students: [],
  monthSessions: [],
  notifications: { reminders: [], notifications: [] },
  activeTab: "classes",
  selectedClassId: null,
  scheduleMode: "week",
  sessionFilter: "all",
  classSearch: "",
  studentSearch: "",
  editingClassId: null,
  editingStudentId: null,
  editingSessionId: null,
  reportClassId: null,
  reportNote: "Học sinh tiếp thu bài tốt, cần duy trì làm bài tập về nhà đầy đủ.",
  quizClassId: null,
  quizSubject: "",
  quizSubTab: "exams", // "exams" | "quizzes" | "materials" | "history"
  historyFilter: "all", // "all" | "exam" | "game"
  quizzes: [],
  materials: [],
  pendingMaterialId: null,
  quizAttempts: [],
  activeQuizId: null,
  quizMode: "list", // "list" | "play" | "game"
  showOverviewTuition: false,
  showClassTuition: false,
  showReportTuition: false,
};

const eyeIconSvg = visible =>
  visible
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const esc = t =>
  String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => new Intl.NumberFormat("vi-VN").format(Number(n) || 0) + "đ";
const dmy = d => (d ? d.split("-").reverse().join("/") : "");
const monthVal = () => $("#month").value;
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function toast(msg, type = "info") {
  const container = $("#toastContainer");
  try {
    if (container.matches(":popover-open")) container.hidePopover();
    container.showPopover();
  } catch {}
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
    if (!container.children.length) {
      try { container.hidePopover(); } catch {}
    }
  }, 4200);
}

const API_BASE = location.port === "5500" || location.protocol === "file:" ? "http://127.0.0.1:8000" : "";

async function api(url, opt = {}) {
  const fullUrl = url.startsWith("/api") ? API_BASE + url : url;
  const r = await fetch(fullUrl, { headers: { "Content-Type": "application/json" }, ...opt });
  if (!r.ok) {
    const e = await r.json().catch(() => null);
    let msg = "Có lỗi xảy ra, vui lòng kiểm tra lại dữ liệu.";
    if (e && typeof e.detail === "string") {
      msg = e.detail;
    } else if (e && Array.isArray(e.detail) && e.detail.length) {
      msg = e.detail.map(x => x.msg || "Dữ liệu không hợp lệ").join(", ");
    } else if (r.status === 404 || r.status === 405) {
      msg = `Không kết nối được API (${r.status}). Hãy mở đúng địa chỉ http://127.0.0.1:8000 (không dùng Live Server cổng 5500).`;
    }
    toast(msg, "error");
    throw new Error(msg);
  }
  return r.status === 204 ? null : r.json();
}

async function loadAll() {
  const m = monthVal();
  const data = await api(`/api/bootstrap?month=${m}`);
  state.classes = data.classes || [];
  state.students = data.students || [];
  state.monthSessions = data.sessions || [];
  state.notifications = data.notifications || { reminders: [], notifications: [] };

  if (!state.classes.some(c => c.id === state.selectedClassId)) {
    state.selectedClassId = state.classes[0]?.id ?? null;
  }
  if (!state.classes.some(c => c.id === state.reportClassId)) {
    state.reportClassId = state.classes[0]?.id ?? null;
  }

  renderNotifications();
  if (state.activeTab === "classes" && $("#kpiGrid")) {
    patchClassesTab();
  } else {
    const scrollY = window.scrollY;
    renderCurrentTab();
    window.scrollTo(0, scrollY);
  }
}

/* ---------- Notifications ---------- */
function renderNotifications() {
  const { reminders, notifications } = state.notifications;
  const unreadStored = notifications.filter(n => !n.is_read).length;
  const totalUnread = reminders.length + unreadStored;

  const badge = $("#notifBadge");
  badge.textContent = totalUnread > 99 ? "99+" : totalUnread;
  badge.classList.toggle("hidden", totalUnread === 0);

  const items = [
    ...reminders.map(r => `
      <div class="notif-item reminder">
        <span class="notif-dot"></span>
        <div class="notif-content">
          <strong>${esc(r.title)}</strong>
          <p>${esc(r.message)}</p>
        </div>
      </div>`),
    ...notifications.map(n => `
      <div class="notif-item ${n.is_read ? "" : "unread"}" data-notif-id="${n.id}">
        <span class="notif-dot"></span>
        <div class="notif-content">
          <strong>${esc(n.title)}</strong>
          <p>${esc(n.message)}</p>
        </div>
      </div>`),
  ];

  $("#notifList").innerHTML = items.length
    ? items.join("")
    : `<div class="notif-empty">Chưa có thông báo hay lịch nhắc nào.</div>`;
}

function triggerBrowserReminders() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const { reminders } = state.notifications;
  if (reminders.length > 0) {
    const first = reminders[0];
    new Notification(first.title, { body: first.message });
  }
}

/* ---------- Tab Router ---------- */
function renderCurrentTab() {
  if (typeof stopWarmupGameTimer === "function") stopWarmupGameTimer();
  $$(".nav-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === state.activeTab));
  if (state.activeTab === "classes") renderClassesTab();
  else if (state.activeTab === "schedule") renderScheduleTab();
  else if (state.activeTab === "students") renderStudentsTab();
  else if (state.activeTab === "report") renderReportTab();
  else if (state.activeTab === "quiz") renderQuizTab();
}

/* ---------- TAB 1: Classes & Summary ---------- */
function renderClassListItems() {
  const filtered = state.classes.filter(c => {
    const q = state.classSearch.trim().toLowerCase();
    if (!q) return true;
    return [c.name, c.student, c.subject].some(v => (v || "").toLowerCase().includes(q));
  });
  return filtered.length
    ? filtered
        .map(
          c => `
      <li class="class-card-item ${c.id === state.selectedClassId ? "active" : ""}" data-class-id="${c.id}" style="border-left-color:${esc(c.color || "#0D9488")}">
        <div class="class-card-top">
          <strong>${esc(c.name)}</strong>
          <span class="tag ${c.is_paid ? "paid" : "unpaid"}">${c.is_paid ? "Đã thu" : "Chưa thu"}</span>
        </div>
        <div class="class-card-meta">${esc([c.student, c.subject].filter(Boolean).join(" · ") || "Chưa cập nhật HS")}</div>
        <div class="class-card-bottom">
          <span>${c.taught} buổi (${c.hours}h)</span>
          <span style="color:var(--primary-dark)">${money(c.income)}</span>
        </div>
      </li>`
        )
        .join("")
    : `<li class="empty-state">Không tìm thấy lớp nào.</li>`;
}

function renderKpiHtml() {
  const sum = k => state.classes.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const totalIncome = sum("income");
  const paidIncome = state.classes.filter(c => c.is_paid).reduce((a, c) => a + c.income, 0);
  const totalScheduled = sum("scheduled_count");
  return `
      <div class="kpi-card">
        <div class="kpi-label">Buổi đã dạy (tháng ${monthVal().slice(5)})</div>
        <div class="kpi-value">${sum("taught")} buổi</div>
        <div class="kpi-sub">${totalScheduled} buổi sắp tới · ${sum("absent")} buổi nghỉ</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Tổng giờ giảng dạy</div>
        <div class="kpi-value">${+sum("hours").toFixed(1)} giờ</div>
        <div class="kpi-sub">Tính trên các buổi đã dạy &amp; dạy bù</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">
          <span>Tổng học phí tháng</span>
          <button type="button" class="fee-eye-btn" id="toggleOverviewTuitionBtn" title="${state.showOverviewTuition ? "Ẩn học phí" : "Hiện học phí"}" aria-label="${state.showOverviewTuition ? "Ẩn học phí" : "Hiện học phí"}">
            ${eyeIconSvg(state.showOverviewTuition)}
          </button>
        </div>
        <div class="kpi-value money">${state.showOverviewTuition ? money(totalIncome) : "•••••• đ"}</div>
        <div class="kpi-sub">${state.showOverviewTuition ? `Đã thu: ${money(paidIncome)} · Chưa thu: ${money(totalIncome - paidIncome)}` : "Đã thu: •••• · Chưa thu: ••••"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Số lớp đang quản lý</div>
        <div class="kpi-value">${state.classes.length} lớp</div>
        <div class="kpi-sub">${state.students.length} hồ sơ học sinh</div>
      </div>`;
}

function renderSummaryTableRows() {
  return state.classes.length
    ? state.classes
        .map(
          c => `
      <tr>
        <td><strong>${esc(c.name)}</strong></td>
        <td>${esc(c.student || "—")}</td>
        <td><strong>${c.taught}</strong></td>
        <td>${c.absent}</td>
        <td>${c.scheduled_count}</td>
        <td>${money(c.fee)}</td>
        <td><strong style="color:var(--primary-dark)">${money(c.income)}</strong></td>
        <td>
          <button type="button" class="btn btn-sm ${c.is_paid ? "btn-success-soft" : "btn-ghost"}" data-toggle-paid="${c.id}" data-paid="${c.is_paid ? 1 : 0}">
            ${c.is_paid ? "Đã thu" : "Chưa thu"}
          </button>
        </td>
        <td class="td-actions">
          <button type="button" class="btn btn-sm btn-soft" data-quick-report="${c.id}">Báo cáo</button>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="9" class="empty-state">Chưa có dữ liệu lớp học.</td></tr>`;
}

function patchClassesTab() {
  $("#kpiGrid").innerHTML = renderKpiHtml();
  $("#classList").innerHTML = renderClassListItems();
  $("#summaryTableBody").innerHTML = renderSummaryTableRows();

  const selected = state.classes.find(c => c.id === state.selectedClassId);
  if (!selected) {
    $("#classDetailBox").innerHTML = `<div class="panel empty-state">Chưa có lớp học nào. Bấm <strong>“+ Thêm lớp”</strong> ở góc trên để bắt đầu!</div>`;
    return;
  }
  const classSessions = state.monthSessions
    .filter(s => s.class_id === selected.id)
    .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));

  const detailStats = $("#classStatsRow");
  const filterTabs = $("#sessionFilterTabs");
  const cardsList = $("#sessionCardsList");
  const detailTitle = $("#classDetailTitle");

  if (detailStats && filterTabs && cardsList && detailTitle && Number(detailTitle.dataset.classId) === selected.id) {
    detailStats.innerHTML = renderClassStatsHtml(selected);
    filterTabs.innerHTML = renderSessionFilterTabsHtml(classSessions);
    cardsList.innerHTML = renderSessionCardsHtml(classSessions);
  } else {
    $("#classDetailBox").innerHTML = renderSelectedClassDetail(selected, classSessions);
    bindClassDetailEvents(selected);
  }
}

function renderClassesTab() {
  const selected = state.classes.find(c => c.id === state.selectedClassId);
  const classSessions = selected
    ? state.monthSessions
        .filter(s => s.class_id === selected.id)
        .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time))
    : [];

  $("#appMain").innerHTML = `
    <section class="kpi-grid" id="kpiGrid">
      ${renderKpiHtml()}
    </section>

    <section class="workspace">
      <aside class="panel">
        <div class="panel-head">
          <h2>Danh sách lớp</h2>
          <button type="button" class="btn btn-sm btn-soft" id="asideAddClass">+ Thêm</button>
        </div>
        <input type="search" class="search-input" id="classSearchInput" placeholder="Tìm lớp, học sinh, môn..." value="${esc(state.classSearch)}">
        <ul class="class-list" id="classList">
          ${renderClassListItems()}
        </ul>
      </aside>

      <div>
        <div id="classDetailBox">
          ${
            selected
              ? renderSelectedClassDetail(selected, classSessions)
              : `<div class="panel empty-state">Chưa có lớp học nào. Bấm <strong>“+ Thêm lớp”</strong> ở góc trên để bắt đầu!</div>`
          }
        </div>

        <div class="panel">
          <div class="panel-head">
            <h3>Bảng tổng hợp số buổi &amp; học phí tháng ${monthVal()}</h3>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Lớp</th>
                  <th>Học sinh</th>
                  <th>Đã dạy</th>
                  <th>Nghỉ</th>
                  <th>Sắp tới</th>
                  <th>Đơn giá</th>
                  <th>Thành tiền</th>
                  <th>Thu tiền</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="summaryTableBody">
                ${renderSummaryTableRows()}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  `;

  bindClassesTabEvents(selected);
}

function renderClassStatsHtml(c) {
  return `
    <div class="stat-box"><b>${c.taught}</b><span>Buổi đã dạy</span></div>
    <div class="stat-box"><b>${c.hours}h</b><span>Tổng giờ dạy</span></div>
    <div class="stat-box"><b>${c.absent}</b><span>Học sinh nghỉ</span></div>
    <div class="stat-box highlight">
      <button type="button" class="fee-eye-btn report-eye-btn" id="toggleClassTuitionBtn" title="${state.showClassTuition ? "Ẩn học phí" : "Hiện học phí"}" aria-label="${state.showClassTuition ? "Ẩn học phí" : "Hiện học phí"}">
        ${eyeIconSvg(state.showClassTuition)}
      </button>
      <b>${state.showClassTuition ? money(c.income) : "•••••• đ"}</b>
      <span>Học phí tháng này</span>
    </div>`;
}

function renderSessionFilterTabsHtml(sessions) {
  return `
    <button type="button" class="session-filter-btn ${state.sessionFilter === "all" ? "active" : ""}" data-sfilter="all">Tất cả (${sessions.length})</button>
    <button type="button" class="session-filter-btn ${state.sessionFilter === "scheduled" ? "active" : ""}" data-sfilter="scheduled">Sắp dạy (${sessions.filter(x => x.status === "scheduled").length})</button>
    <button type="button" class="session-filter-btn ${state.sessionFilter === "done" ? "active" : ""}" data-sfilter="done">Đã dạy (${sessions.filter(x => x.status === "done" || x.status === "makeup").length})</button>
    <button type="button" class="session-filter-btn ${state.sessionFilter === "absent" ? "active" : ""}" data-sfilter="absent">Nghỉ (${sessions.filter(x => x.status === "absent").length})</button>`;
}

function renderSelectedClassDetail(c, sessions) {
  const schedChips = (c.schedules || [])
    .map(s => `<span class="sched-chip">${DAYS[s.day_of_week]} · ${s.start_time}–${s.end_time}</span>`)
    .join("");

  const today = todayIso();
  const defStart = c.schedules?.[0]?.start_time || "19:00";
  const defEnd = c.schedules?.[0]?.end_time || "20:30";

  return `
    <div class="panel">
      <div class="class-hero">
        <div class="class-hero-title">
          <span class="color-pill" style="background:${esc(c.color || "#0D9488")}"></span>
          <div>
            <h2 id="classDetailTitle" data-class-id="${c.id}">${esc(c.name)}</h2>
            <p class="class-meta-line">
              ${esc([c.student ? `HS: ${c.student}` : "", c.subject, c.fee ? `${money(c.fee)}/buổi` : ""].filter(Boolean).join(" · "))}
            </p>
            ${c.address ? `<p class="class-meta-line">Địa điểm: <strong>${esc(c.address)}</strong></p>` : ""}
            ${c.note ? `<p class="class-meta-line">${esc(c.note)}</p>` : ""}
          </div>
        </div>

        <div class="class-hero-actions">
          <button type="button" class="btn btn-sm btn-primary" id="routeClassBtn">Chỉ đường</button>
          <button type="button" class="btn btn-sm btn-ghost" id="editClassBtn">Sửa lớp</button>
          ${
            c.schedules?.length
              ? `<button type="button" class="btn btn-sm btn-soft" id="genMonthBtn">Tạo lịch tháng ${monthVal()}</button>`
              : ""
          }
          <button type="button" class="btn btn-sm btn-soft" data-quick-report="${c.id}">Xuất báo cáo PH</button>
          <button type="button" class="btn btn-sm btn-soft" data-quick-quiz="${c.id}">Đề &amp; Quiz</button>
          <button type="button" class="btn btn-sm btn-danger-ghost" id="delClassBtn">Xóa lớp</button>
        </div>
      </div>

      ${schedChips ? `<div class="schedule-chips">${schedChips}</div>` : ""}

      <div class="stats-row" id="classStatsRow">
        ${renderClassStatsHtml(c)}
      </div>
    </div>

    <form class="panel quick-form" id="quickSessionForm">
      <label>Ngày học
        <input type="date" name="date" value="${today}" required>
      </label>
      <label>Bắt đầu
        <input type="time" name="start_time" value="${defStart}" required>
      </label>
      <label>Kết thúc
        <input type="time" name="end_time" value="${defEnd}" required>
      </label>
      <label>Trạng thái
        <select name="status">
          <option value="done">Đã dạy</option>
          <option value="scheduled">Sắp dạy (Lịch hẹn)</option>
          <option value="makeup">Dạy bù</option>
          <option value="absent">Học sinh nghỉ</option>
        </select>
      </label>
      <label class="span-full">Nội dung buổi học / Bài tập về nhà
        <input name="note" placeholder="VD: Luyện đề giữa kỳ, giao 4 bài tập hình học...">
      </label>
      <div class="span-full" style="display:flex;justify-content:flex-end">
        <button class="btn btn-primary" type="submit">+ Ghi nhận buổi học</button>
      </div>
    </form>

    <div class="panel">
      <div class="panel-head">
        <h3>Chi tiết các buổi học (${sessions.length})</h3>
        <div class="session-filter-tabs" id="sessionFilterTabs">
          ${renderSessionFilterTabsHtml(sessions)}
        </div>
      </div>

      <div class="session-cards" id="sessionCardsList">
        ${renderSessionCardsHtml(sessions)}
      </div>
    </div>
  `;
}

function renderSessionCardsHtml(sessions) {
  const list = sessions.filter(s => {
    if (state.sessionFilter === "all") return true;
    if (state.sessionFilter === "done") return s.status === "done" || s.status === "makeup";
    return s.status === state.sessionFilter;
  });
  if (!list.length) {
    return `<div class="empty-state">Không có buổi học nào trong mục này.</div>`;
  }
  const today = todayIso();
  return list
    .map(s => {
      const dow = DAYS[new Date(s.date + "T00:00").getDay()];
      const shortDate = dmy(s.date).slice(0, 5);
      const isToday = s.date === today;
      return `
        <div class="session-card status-${s.status}">
          <div class="session-card-left">
            <div class="session-date-box">
              <span class="dow">${dow}</span>
              <span class="dmy">${shortDate}</span>
            </div>
            <div class="session-info">
              <div class="session-info-top">
                <span class="session-time">${s.start_time} – ${s.end_time}</span>
                <span class="tag ${s.status}">${STATUS[s.status]}</span>
                ${isToday ? `<span class="tag today-badge">Hôm nay</span>` : ""}
              </div>
              <div class="session-note">${esc(s.note || "Chưa có ghi chú bài học")}</div>
            </div>
          </div>

          <div class="session-att-bar">
            <button type="button" class="att-btn done ${s.status === "done" ? "on" : ""}" data-set-status="${s.id}" data-status="done">✓ Đã dạy</button>
            <button type="button" class="att-btn makeup ${s.status === "makeup" ? "on" : ""}" data-set-status="${s.id}" data-status="makeup">Dạy bù</button>
            <button type="button" class="att-btn absent ${s.status === "absent" ? "on" : ""}" data-set-status="${s.id}" data-status="absent">HS nghỉ</button>
            <button type="button" class="btn btn-sm btn-ghost" data-edit-session="${s.id}">Sửa</button>
            <button type="button" class="btn btn-sm btn-danger-ghost" data-del-session="${s.id}">Xóa</button>
          </div>
        </div>`;
    })
    .join("");
}

function bindClassDetailEvents(selected) {
  $("#routeClassBtn")?.addEventListener("click", () => {
    if (!selected) return;
    if (!selected.address) {
      toast("Lớp chưa có địa điểm dạy. Hãy chọn Tỉnh/Phường để lưu địa chỉ trước nhé!", "warn");
      openClassModal(selected);
      return;
    }
    openRouteMap(selected.name, selected.address);
  });

  $("#editClassBtn")?.addEventListener("click", () => {
    if (selected) openClassModal(selected);
  });

  $("#genMonthBtn")?.addEventListener("click", async () => {
    const res = await api(`/api/classes/${selected.id}/generate-sessions?month=${monthVal()}`, { method: "POST" });
    toast(`Đã tạo thêm ${res.created} buổi vào lịch tháng ${monthVal()}!`);
    loadAll();
  });

  $("#delClassBtn")?.addEventListener("click", async () => {
    if (confirm(`Xóa lớp "${selected.name}" và toàn bộ buổi học của lớp?`)) {
      await api(`/api/classes/${selected.id}`, { method: "DELETE" });
      toast("Đã xóa lớp học.");
      loadAll();
    }
  });

  $("#quickSessionForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ ...data, class_id: selected.id }),
    });
    toast("Đã lưu buổi học!");
    loadAll();
  });

  $("#classDetailBox")?.querySelectorAll("[data-quick-report]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.reportClassId = Number(btn.dataset.quickReport);
      state.activeTab = "report";
      renderCurrentTab();
    });
  });

  $("#classDetailBox")?.querySelectorAll("[data-quick-quiz]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.quizClassId = Number(btn.dataset.quickQuiz);
      state.quizMode = "list";
      state.activeTab = "quiz";
      renderCurrentTab();
    });
  });

  $("#sessionFilterTabs")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-sfilter]");
    if (!btn) return;
    state.sessionFilter = btn.dataset.sfilter;
    $("#sessionFilterTabs").querySelectorAll("[data-sfilter]").forEach(b => b.classList.toggle("active", b === btn));
    const classSessions = state.monthSessions
      .filter(s => s.class_id === selected.id)
      .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
    $("#sessionCardsList").innerHTML = renderSessionCardsHtml(classSessions);
  });

  $("#sessionCardsList")?.addEventListener("click", async e => {
    const statusBtn = e.target.closest("[data-set-status]");
    if (statusBtn) {
      const sid = statusBtn.dataset.setStatus;
      const newStatus = statusBtn.dataset.status;
      await api(`/api/sessions/${sid}`, {
        method: "PUT",
        body: JSON.stringify({ status: newStatus }),
      });
      toast(`Đã điểm danh: ${STATUS[newStatus]}`);
      loadAll();
      return;
    }
    const editBtn = e.target.closest("[data-edit-session]");
    if (editBtn) {
      const s = state.monthSessions.find(x => x.id === Number(editBtn.dataset.editSession));
      if (s) openSessionModal(s);
      return;
    }
    const delBtn = e.target.closest("[data-del-session]");
    if (delBtn && confirm("Xóa buổi học này?")) {
      await api(`/api/sessions/${delBtn.dataset.delSession}`, { method: "DELETE" });
      toast("Đã xóa buổi học.");
      loadAll();
    }
  });
}

function bindClassesTabEvents(selected) {
  $("#kpiGrid")?.addEventListener("click", e => {
    if (e.target.closest("#toggleOverviewTuitionBtn")) {
      state.showOverviewTuition = !state.showOverviewTuition;
      $("#kpiGrid").innerHTML = renderKpiHtml();
    }
  });
  $("#classDetailBox")?.addEventListener("click", e => {
    if (e.target.closest("#toggleClassTuitionBtn")) {
      state.showClassTuition = !state.showClassTuition;
      const cls = state.classes.find(c => c.id === state.selectedClassId);
      if (cls && $("#classStatsRow")) {
        $("#classStatsRow").innerHTML = renderClassStatsHtml(cls);
      }
    }
  });
  $("#asideAddClass")?.addEventListener("click", () => openClassModal());
  $("#classSearchInput")?.addEventListener("input", e => {
    state.classSearch = e.target.value;
    $("#classList").innerHTML = renderClassListItems();
  });

  $("#classList")?.addEventListener("click", e => {
    const item = e.target.closest("[data-class-id]");
    if (!item) return;
    const newId = Number(item.dataset.classId);
    if (newId === state.selectedClassId) return;
    state.selectedClassId = newId;
    $$("#classList .class-card-item").forEach(li => li.classList.toggle("active", Number(li.dataset.classId) === newId));
    const cls = state.classes.find(c => c.id === newId);
    if (cls) {
      const sessions = state.monthSessions
        .filter(s => s.class_id === cls.id)
        .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
      $("#classDetailBox").innerHTML = renderSelectedClassDetail(cls, sessions);
      bindClassDetailEvents(cls);
    }
  });

  bindClassDetailEvents(selected);

  $("#summaryTableBody")?.addEventListener("click", async e => {
    const paidBtn = e.target.closest("[data-toggle-paid]");
    if (paidBtn) {
      const classId = Number(paidBtn.dataset.togglePaid);
      const isPaid = paidBtn.dataset.paid !== "1";
      await api("/api/payments", {
        method: "POST",
        body: JSON.stringify({ class_id: classId, month: monthVal(), is_paid: isPaid }),
      });
      toast(isPaid ? "Đã đánh dấu đã thu học phí!" : "Đã chuyển về chưa thu.");
      loadAll();
      return;
    }
    const repBtn = e.target.closest("[data-quick-report]");
    if (repBtn) {
      state.reportClassId = Number(repBtn.dataset.quickReport);
      state.activeTab = "report";
      renderCurrentTab();
    }
  });
}

/* ---------- TAB 2: Schedule / Calendar ---------- */
function renderScheduleTab() {
  const { reminders } = state.notifications;
  const upcomingHtml = reminders.length
    ? `<div class="panel" style="background:#FFFBEB;border-color:#FDE68A">
        <div class="panel-head" style="margin-bottom:8px">
          <h3>Nhắc lịch sắp tới (Hôm nay &amp; Ngày mai)</h3>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          ${reminders
            .map(
              r => `<button class="btn btn-sm btn-ghost" data-cal-session="${r.session_id}" style="background:#fff">
                <strong>${esc(r.title)}</strong> · ${esc(r.message)}
              </button>`
            )
            .join("")}
        </div>
      </div>`
    : "";

  $("#appMain").innerHTML = `
    ${upcomingHtml}
    <div class="schedule-toolbar">
      <div>
        <h2 style="margin:0;font-size:20px">Lịch dạy tháng ${monthVal()}</h2>
        <span style="font-size:13px;color:var(--muted)">Bấm vào từng buổi học trên lịch để điểm danh nhanh hoặc chỉnh sửa</span>
      </div>
      <div class="view-switch">
        <button id="modeWeek" class="${state.scheduleMode === "week" ? "active" : ""}">Lịch tuần này</button>
        <button id="modeMonth" class="${state.scheduleMode === "month" ? "active" : ""}">Lịch cả tháng</button>
      </div>
    </div>
    ${state.scheduleMode === "week" ? renderWeekView() : renderMonthView()}
  `;

  $("#modeWeek").onclick = () => {
    state.scheduleMode = "week";
    renderScheduleTab();
  };
  $("#modeMonth").onclick = () => {
    state.scheduleMode = "month";
    renderScheduleTab();
  };

  $$("[data-cal-session]").forEach(btn => {
    btn.addEventListener("click", () => {
      const s = state.monthSessions.find(x => x.id === Number(btn.dataset.calSession));
      if (s) openSessionModal(s);
    });
  });
}

function renderWeekView() {
  const now = new Date();
  const mondayOffset = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() - mondayOffset);
  const today = todayIso();

  const cols = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const daySessions = state.monthSessions.filter(s => s.date === iso);
    return `
      <div class="week-col">
        <div class="week-col-head ${iso === today ? "today" : ""}">
          ${DAYS[d.getDay()]} · ${dmy(iso).slice(0, 5)}
        </div>
        <div class="week-col-body">
          ${
            daySessions.length
              ? daySessions
                  .map(
                    s => `
                <button class="cal-event" data-cal-session="${s.id}" style="border-left-color:${esc(s.class_color || "#0D9488")}">
                  <strong>${s.start_time}–${s.end_time}</strong>
                  <div>${esc(s.class_name)}</div>
                  <span class="tag ${s.status}" style="margin-top:4px">${STATUS[s.status]}</span>
                </button>`
                  )
                  .join("")
              : `<div style="color:var(--muted);font-size:12px;text-align:center;margin-top:20px">Trống</div>`
          }
        </div>
      </div>`;
  }).join("");

  return `<div class="week-grid">${cols}</div>`;
}

function renderMonthView() {
  const [y, m] = monthVal().split("-").map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const lastDate = new Date(y, m, 0).getDate();
  const startPad = (firstDay.getDay() + 6) % 7; // Mon=0..Sun=6
  const today = todayIso();

  const headers = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "CN"]
    .map(d => `<div class="cal-dow">${d}</div>`)
    .join("");

  let cells = "";
  for (let i = 0; i < startPad; i++) cells += `<div class="cal-cell other"></div>`;

  for (let day = 1; day <= lastDate; day++) {
    const iso = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const list = state.monthSessions.filter(s => s.date === iso);
    cells += `
      <div class="cal-cell ${iso === today ? "today" : ""}">
        <div class="cal-day-num">${day}</div>
        ${list
          .map(
            s => `
          <button class="cal-event" data-cal-session="${s.id}" style="border-left-color:${esc(s.class_color || "#0D9488")}">
            <strong>${s.start_time} ${esc(s.class_name)}</strong>
            <span>${STATUS[s.status]}</span>
          </button>`
          )
          .join("")}
      </div>`;
  }

  return `<div class="cal-grid">${headers}${cells}</div>`;
}

/* ---------- TAB 3: Students CRUD ---------- */
function renderStudentRows() {
  const q = state.studentSearch.trim().toLowerCase();
  const list = state.students.filter(
    st => !q || [st.name, st.parent_name, st.grade, st.parent_phone].some(v => (v || "").toLowerCase().includes(q))
  );
  return list.length
    ? list
        .map(
          st => `
      <tr>
        <td><strong>${esc(st.name)}</strong>${st.phone ? `<div style="font-size:12px;color:var(--muted)">${esc(st.phone)}</div>` : ""}</td>
        <td>${esc(st.grade || "—")}</td>
        <td>${esc(st.parent_name || "—")}</td>
        <td>${esc(st.parent_phone || "—")}</td>
        <td>${esc(st.address || "—")}</td>
        <td><span class="tag scheduled">${st.class_count} lớp</span></td>
        <td>${esc(st.note || "—")}</td>
        <td class="td-actions">
          <button type="button" class="btn btn-sm btn-ghost" data-edit-student="${st.id}">Sửa</button>
          <button type="button" class="btn btn-sm btn-danger-ghost" data-del-student="${st.id}">Xóa</button>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="8" class="empty-state">Chưa có hồ sơ học sinh nào.</td></tr>`;
}

function renderStudentsTab() {
  $("#appMain").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div>
          <h2>Danh sách Học sinh (${state.students.length})</h2>
          <span style="font-size:13px;color:var(--muted)">Quản lý thông tin học sinh và liên hệ phụ huynh</span>
        </div>
        <button type="button" class="btn btn-primary" id="addStudentBtn">+ Thêm học sinh</button>
      </div>

      <input type="search" class="search-input" id="studentSearchInput" placeholder="Tìm tên học sinh, phụ huynh, SĐT, khối lớp..." value="${esc(state.studentSearch)}" style="max-width:380px">

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Học sinh</th>
              <th>Khối / Lớp</th>
              <th>Phụ huynh</th>
              <th>SĐT Phụ huynh</th>
              <th>Địa chỉ</th>
              <th>Số lớp</th>
              <th>Ghi chú</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="studentsTbody">
            ${renderStudentRows()}
          </tbody>
        </table>
      </div>
    </div>
  `;

  $("#addStudentBtn").onclick = () => openStudentModal();
  $("#studentSearchInput").oninput = e => {
    state.studentSearch = e.target.value;
    $("#studentsTbody").innerHTML = renderStudentRows();
  };

  $("#studentsTbody").addEventListener("click", async e => {
    const editBtn = e.target.closest("[data-edit-student]");
    if (editBtn) {
      const st = state.students.find(x => x.id === Number(editBtn.dataset.editStudent));
      if (st) openStudentModal(st);
      return;
    }
    const delBtn = e.target.closest("[data-del-student]");
    if (delBtn && confirm("Xóa hồ sơ học sinh này? (Các lớp liên kết vẫn được giữ lại)")) {
      await api(`/api/students/${delBtn.dataset.delStudent}`, { method: "DELETE" });
      toast("Đã xóa hồ sơ học sinh.");
      loadAll();
    }
  });
}

/* ---------- TAB 4: Parent Report ---------- */
function renderReportTab() {
  if (!state.classes.length) {
    $("#appMain").innerHTML = `<div class="panel empty-state">Chưa có lớp học nào để tạo báo cáo.</div>`;
    return;
  }

  const cls = state.classes.find(c => c.id === state.reportClassId) || state.classes[0];
  const sessions = state.monthSessions
    .filter(s => s.class_id === cls.id && s.status !== "scheduled")
    .sort((a, b) => a.date.localeCompare(b.date));

  $("#appMain").innerHTML = `
    <div class="panel no-print">
      <div class="report-controls">
        <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600">
          Chọn lớp xuất báo cáo
          <select id="reportClassSelect">
            ${state.classes.map(c => `<option value="${c.id}" ${c.id === cls.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600">
          Nhận xét chung gửi phụ huynh
          <input id="reportNoteInput" value="${esc(state.reportNote)}" placeholder="Nhập lời nhắn cho phụ huynh...">
        </label>
        <div class="report-actions">
          <button class="btn btn-primary" id="downloadReportHtml">Tải file HTML</button>
          <button class="btn btn-soft" id="printReportBtn">In / Lưu PDF</button>
          <button class="btn btn-ghost" id="copyZaloBtn">Sao chép gửi Zalo</button>
        </div>
      </div>
    </div>

    <article class="report-sheet" id="reportSheet">
      <div class="report-header">
        <div>
          <h2>BÁO CÁO HỌC TẬP &amp; HỌC PHÍ</h2>
          <p>Tháng ${monthVal().split("-").reverse().join("/")} · Lớp ${esc(cls.name)}</p>
        </div>
        <div style="text-align:right;font-size:13px;color:var(--muted)">
          <div>Ngày lập: ${dmy(todayIso())}</div>
          <div>Trạng thái: <strong>${cls.is_paid ? "Đã thanh toán" : "Chưa thanh toán"}</strong></div>
        </div>
      </div>

      <div class="report-info-grid">
        <div><strong>Học sinh:</strong> ${esc(cls.student || "—")}</div>
        <div><strong>Môn học:</strong> ${esc(cls.subject || "—")}</div>
        <div><strong>Phụ huynh:</strong> ${esc(cls.parent_name || "—")}</div>
        <div><strong>SĐT Phụ huynh:</strong> ${esc(cls.parent_phone || "—")}</div>
      </div>

      <div class="report-summary-boxes">
        <div class="report-box"><b>${cls.taught}</b><span>Số buổi đã học</span></div>
        <div class="report-box"><b>${cls.absent}</b><span>Số buổi nghỉ</span></div>
        <div class="report-box" id="reportFeePerSessionBox"><b>${state.showReportTuition ? money(cls.fee) : "•••••• đ"}</b><span>Học phí / buổi</span></div>
        <div class="report-box fee" id="reportTotalFeeBox">
          <button type="button" class="fee-eye-btn report-eye-btn no-print" id="toggleReportTuitionBtn" title="${state.showReportTuition ? "Ẩn học phí" : "Hiện học phí"}" aria-label="${state.showReportTuition ? "Ẩn học phí" : "Hiện học phí"}">
            ${eyeIconSvg(state.showReportTuition)}
          </button>
          <b>${state.showReportTuition ? money(cls.income) : "•••••• đ"}</b>
          <span>Tổng học phí</span>
        </div>
      </div>

      <h3 style="margin:0 0 10px;font-size:15px">Chi tiết các buổi học trong tháng</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>STT</th><th>Ngày học</th><th>Thời gian</th><th>Trạng thái</th><th>Nội dung &amp; Nhận xét</th></tr>
          </thead>
          <tbody>
            ${
              sessions.length
                ? sessions
                    .map(
                      (s, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td>${DAYS[new Date(s.date + "T00:00").getDay()]}, ${dmy(s.date)}</td>
                    <td>${s.start_time}–${s.end_time}</td>
                    <td><span class="tag ${s.status}">${STATUS[s.status]}</span></td>
                    <td>${esc(s.note || "Hoàn thành nội dung buổi học")}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="empty-state">Chưa có buổi học nào được điểm danh trong tháng này.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <div class="report-note-box">
        <strong>Nhận xét của gia sư:</strong>
        <p style="margin:6px 0 0" id="reportNotePreview">${esc(state.reportNote)}</p>
      </div>
    </article>
  `;

  $("#toggleReportTuitionBtn").onclick = () => {
    state.showReportTuition = !state.showReportTuition;
    const btn = $("#toggleReportTuitionBtn");
    btn.innerHTML = eyeIconSvg(state.showReportTuition);
    const label = state.showReportTuition ? "Ẩn học phí" : "Hiện học phí";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    $("#reportFeePerSessionBox b").textContent = state.showReportTuition ? money(cls.fee) : "•••••• đ";
    $("#reportTotalFeeBox b").textContent = state.showReportTuition ? money(cls.income) : "•••••• đ";
  };
  $("#reportClassSelect").onchange = e => {
    state.reportClassId = Number(e.target.value);
    renderReportTab();
  };
  $("#reportNoteInput").oninput = e => {
    state.reportNote = e.target.value;
    $("#reportNotePreview").textContent = state.reportNote;
  };
  $("#printReportBtn").onclick = () => window.print();

  $("#copyZaloBtn").onclick = async () => {
    const lines = [
      `BÁO CÁO HỌC TẬP THÁNG ${monthVal().split("-").reverse().join("/")}`,
      `Lớp: ${cls.name}${cls.student ? ` (HS: ${cls.student})` : ""}`,
      `- Số buổi đã học: ${cls.taught} buổi (${cls.hours} giờ)`,
      `- Số buổi nghỉ: ${cls.absent} buổi`,
      `- Học phí: ${money(cls.fee)}/buổi`,
      `=> Tổng học phí: ${money(cls.income)}`,
      "",
      "Chi tiết buổi học:",
      ...sessions.map(
        s => `• ${dmy(s.date)} (${s.start_time}–${s.end_time}) [${STATUS[s.status]}]: ${s.note || "Đã hoàn thành"}`
      ),
      "",
      `Nhận xét: ${state.reportNote}`,
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    toast("Đã sao chép báo cáo để gửi Zalo!");
  };

  $("#downloadReportHtml").onclick = () => {
    const content = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Báo cáo ${esc(cls.name)} - ${monthVal()}</title><style>body{font-family:"Segoe UI",Arial,sans-serif;background:#f1f5f9;margin:0;padding:24px;color:#0f172a}.report-sheet{background:#fff;max-width:820px;margin:0 auto;padding:30px;border-radius:14px;border:1px solid #e2e8f0}.report-header{display:flex;justify-content:space-between;border-bottom:2px solid #0d9488;padding-bottom:14px;margin-bottom:18px}.report-header h2{margin:0;color:#0f766e}.report-info-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;background:#f8fafc;padding:14px;border-radius:10px;margin-bottom:18px;font-size:14px}.report-summary-boxes{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px}.report-box{border:1px solid #e2e8f0;border-radius:10px;padding:12px;text-align:center}.report-box b{display:block;font-size:20px}.report-box.fee{background:#f0fdfa;border-color:#99f6e4}.report-box.fee b{color:#0f766e}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:9px;border-bottom:1px solid #e2e8f0}th{background:#f8fafc;color:#64748b;font-size:12px}.tag{padding:2px 8px;border-radius:99px;font-size:12px;font-weight:600}.tag.done{background:#d1fae5;color:#065f46}.tag.makeup{background:#fef3c7;color:#92400e}.tag.absent{background:#fee2e2;color:#991b1b}.report-note-box{margin-top:18px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:14px}</style></head><body>${$("#reportSheet").outerHTML}</body></html>`;
    const blob = new Blob([content], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Bao-cao-${cls.name.replace(/[^a-zA-Z0-9_-]+/g, "-")}-${monthVal()}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Đã tải file báo cáo riêng cho phụ huynh!");
  };
}

/* ---------- Modals ---------- */
function addScheduleSlotRow(slot = { day_of_week: 1, start_time: "19:00", end_time: "20:30" }) {
  const row = document.createElement("div");
  row.className = "slot-row";
  row.innerHTML = `
    <select class="slot-day">
      ${DAYS.map((d, i) => `<option value="${i}" ${i === slot.day_of_week ? "selected" : ""}>${d}</option>`).join("")}
    </select>
    <input type="time" class="slot-start" value="${slot.start_time}" required>
    <input type="time" class="slot-end" value="${slot.end_time}" required>
    <button type="button" class="btn btn-sm btn-danger-ghost remove-slot">Xóa</button>
  `;
  row.querySelector(".remove-slot").onclick = () => row.remove();
  $("#scheduleSlots").appendChild(row);
}

let vnUnits = [];
let leafletMap = null;
let routeLayer = null;

async function ensureVnUnits() {
  if (vnUnits.length) return vnUnits;
  try {
    const r = await fetch("vn_units.json");
    if (r.ok) vnUnits = await r.json();
  } catch {}
  return vnUnits;
}

function populateWardSelect(provinceName, selectedWard = "") {
  const wardSel = $("#classWardSelect");
  const prov = vnUnits.find(p => p.name === provinceName);
  if (!prov) {
    wardSel.innerHTML = `<option value="">-- Chọn Phường / Xã --</option>`;
    wardSel.disabled = true;
    return;
  }
  wardSel.disabled = false;
  wardSel.innerHTML =
    `<option value="">-- Chọn Phường / Xã --</option>` +
    prov.wards.map(w => `<option value="${esc(w)}" ${w === selectedWard ? "selected" : ""}>${esc(w)}</option>`).join("");
}

async function openClassModal(cls = null) {
  await ensureVnUnits();
  state.editingClassId = cls ? cls.id : null;
  $("#classDialogTitle").textContent = cls ? "Chỉnh sửa lớp học" : "Thêm lớp mới";
  const form = $("#classForm");
  form.reset();

  $("#classStudentSelect").innerHTML =
    `<option value="">-- Nhập tay bên cạnh --</option>` +
    state.students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");

  const provSel = $("#classProvinceSelect");
  provSel.innerHTML =
    `<option value="">-- Chọn Tỉnh / Thành phố --</option>` +
    vnUnits.map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join("");
  populateWardSelect("");
  $("#classStreetInput").value = "";

  $("#scheduleSlots").innerHTML = "";
  if (cls) {
    form.name.value = cls.name;
    form.student_id.value = cls.student_id || "";
    form.student.value = cls.student || "";
    form.subject.value = cls.subject || "";
    form.fee.value = cls.fee || 0;
    form.note.value = cls.note || "";
    if (cls.address) {
      const parts = cls.address.split(",").map(s => s.trim()).filter(Boolean);
      const matchedProv = vnUnits.find(p => parts.includes(p.name));
      if (matchedProv) {
        provSel.value = matchedProv.name;
        const matchedWard = matchedProv.wards.find(w => parts.includes(w)) || "";
        populateWardSelect(matchedProv.name, matchedWard);
        const streetParts = parts.filter(x => x !== matchedProv.name && x !== matchedWard);
        $("#classStreetInput").value = streetParts.join(", ");
      } else if (isSpace) {
        const planetPos = [
          { left: "26%", top: "24%", deg: "-32deg" },
          { left: "74%", top: "24%", deg: "32deg" },
          { left: "26%", top: "54%", deg: "-50deg" },
          { left: "74%", top: "54%", deg: "50deg" },
        ];
        const rocketEl = $("#spaceRocket");
        if (rocketEl && pickedIdx >= 0 && planetPos[pickedIdx]) {
          const p = planetPos[pickedIdx];
          rocketEl.style.left = p.left;
          rocketEl.style.top = p.top;
          rocketEl.style.transform = `translate(-50%, -50%) rotate(${p.deg}) scale(${isRight ? 1.08 : 0.9})`;
        }
      } else if (isFishing) {
        const linePos = [
          { left: "28%", height: "86px", deg: "18deg" },
          { left: "72%", height: "86px", deg: "-18deg" },
          { left: "28%", height: "152px", deg: "10deg" },
          { left: "72%", height: "152px", deg: "-10deg" },
        ];
        const hookEl = $("#fishingLineHook");
        if (hookEl && pickedIdx >= 0 && linePos[pickedIdx]) {
          const lp = linePos[pickedIdx];
          hookEl.style.left = lp.left;
          hookEl.style.height = lp.height;
          hookEl.style.transform = `rotate(${lp.deg})`;
        }
      } else {
        $("#classStreetInput").value = cls.address;
      }
    }
    const colorRadio = form.querySelector(`input[name="color"][value="${cls.color || "#0D9488"}"]`);
    if (colorRadio) colorRadio.checked = true;
    (cls.schedules || []).forEach(s => addScheduleSlotRow(s));
  } else {
    addScheduleSlotRow();
  }
  $("#classDialog").showModal();
}

function openRouteMap(title, address) {
  $("#mapDialogTitle").textContent = `Chỉ đường: ${title}`;
  $("#mapDestText").textContent = `Lớp: ${title}`;
  $("#mapOriginInput").value = localStorage.getItem("nt_origin") || "";
  $("#mapDestInput").value = address || "";
  $("#openGmapsLink").href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address || "")}&travelmode=two-wheeler`;
  $("#mapDialog").showModal();

  if ($("#mapOriginInput").value.trim() && $("#mapDestInput").value.trim()) {
    calculateAndRenderRoute();
  } else if ($("#mapDestInput").value.trim()) {
    $("#mapStats").textContent = "Đang hiển thị điểm đến trên Google Maps. Nhập Điểm bắt đầu (hoặc bấm Lấy GPS) rồi bấm “Tìm đường”.";
    $("#gmapFrame").src = `https://maps.google.com/maps?q=${encodeURIComponent($("#mapDestInput").value.trim())}&hl=vi&output=embed`;
  } else {
    $("#mapStats").textContent = "Nhập điểm bắt đầu và điểm đến rồi bấm “Tìm đường”.";
    $("#gmapFrame").src = "";
  }
}

function calculateAndRenderRoute() {
  const origin = $("#mapOriginInput").value.trim();
  const destination = $("#mapDestInput").value.trim();
  if (!origin || !destination) {
    toast("Vui lòng nhập đủ Điểm bắt đầu và Điểm đến.", "warn");
    return;
  }
  localStorage.setItem("nt_origin", origin);
  $("#openGmapsLink").href = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&travelmode=two-wheeler`;
  $("#mapStats").innerHTML = `<span>Tuyến đường: <strong>${esc(origin)}</strong> → <strong>${esc(destination)}</strong></span>`;
  $("#gmapFrame").src = `https://maps.google.com/maps?saddr=${encodeURIComponent(origin)}&daddr=${encodeURIComponent(destination)}&hl=vi&dirflg=d&output=embed`;
}

function openStudentModal(st = null) {
  state.editingStudentId = st ? st.id : null;
  $("#studentDialogTitle").textContent = st ? "Cập nhật học sinh" : "Thêm học sinh mới";
  const form = $("#studentForm");
  form.reset();
  if (st) {
    form.name.value = st.name || "";
    form.grade.value = st.grade || "";
    form.phone.value = st.phone || "";
    form.parent_name.value = st.parent_name || "";
    form.parent_phone.value = st.parent_phone || "";
    form.address.value = st.address || "";
    form.note.value = st.note || "";
  }
  $("#studentDialog").showModal();
}

function openSessionModal(s) {
  state.editingSessionId = s.id;
  const form = $("#sessionFormModal");
  $("#sessionClassBanner").textContent = `${s.class_name || ""} ${s.student ? "· HS: " + s.student : ""}`;
  form.date.value = s.date;
  form.status.value = s.status;
  form.start_time.value = s.start_time;
  form.end_time.value = s.end_time;
  form.note.value = s.note || "";
  $("#sessionDialog").showModal();
}

/* ---------- Global Event Bindings ---------- */
$$(".nav-tab").forEach(btn => {
  btn.onclick = () => {
    state.activeTab = btn.dataset.tab;
    renderCurrentTab();
  };
});

$("#addClassBtn").onclick = () => openClassModal();
$("#closeClassDialog").onclick = $("#cancelClass").onclick = () => $("#classDialog").close();
$("#addSlotBtn").onclick = () => addScheduleSlotRow();

$("#classStudentSelect").onchange = e => {
  const st = state.students.find(x => x.id === Number(e.target.value));
  if (st) $("#classStudentInput").value = st.name;
};

$("#classProvinceSelect").onchange = e => populateWardSelect(e.target.value);
$("#closeMapDialog").onclick = $("#closeMapBtn").onclick = () => $("#mapDialog").close();
$("#mapRouteForm").onsubmit = e => {
  e.preventDefault();
  calculateAndRenderRoute();
};
$("#mapUseGpsBtn").onclick = () => {
  if (!navigator.geolocation) {
    toast("Trình duyệt không hỗ trợ GPS.", "warn");
    return;
  }
  $("#mapUseGpsBtn").disabled = true;
  navigator.geolocation.getCurrentPosition(
    pos => {
      $("#mapOriginInput").value = `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`;
      $("#mapUseGpsBtn").disabled = false;
      calculateAndRenderRoute();
    },
    () => {
      toast("Không lấy được GPS, bạn hãy tự nhập địa chỉ bắt đầu.", "warn");
      $("#mapUseGpsBtn").disabled = false;
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
};

$("#classForm").onsubmit = async e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const schedules = $$("#scheduleSlots .slot-row").map(row => ({
    day_of_week: Number(row.querySelector(".slot-day").value),
    start_time: row.querySelector(".slot-start").value,
    end_time: row.querySelector(".slot-end").value,
  }));

  const fullAddress = [
    $("#classStreetInput").value.trim(),
    $("#classWardSelect").value.trim(),
    $("#classProvinceSelect").value.trim(),
  ]
    .filter(Boolean)
    .join(", ");

  const payload = {
    name: fd.get("name"),
    student_id: fd.get("student_id") ? Number(fd.get("student_id")) : null,
    student: fd.get("student"),
    subject: fd.get("subject"),
    fee: Number(fd.get("fee")) || 0,
    color: fd.get("color") || "#0D9488",
    address: fullAddress,
    note: fd.get("note"),
    schedules,
    generate_month: $("#autoGenSchedule").checked ? monthVal() : "",
  };

  if (state.editingClassId) {
    const res = await api(`/api/classes/${state.editingClassId}`, { method: "PUT", body: JSON.stringify(payload) });
    toast(res.generated_sessions ? `Đã cập nhật lớp & ${res.generated_sessions} buổi vào lịch!` : "Đã cập nhật lớp học.");
  } else {
    const res = await api("/api/classes", { method: "POST", body: JSON.stringify(payload) });
    state.selectedClassId = res.id;
    toast(
      res.generated_sessions
        ? `Đã thêm lớp & tự động tạo ${res.generated_sessions} buổi vào lịch + thông báo!`
        : "Đã thêm lớp học mới!"
    );
  }
  $("#classDialog").close();
  loadAll();
};

$("#closeStudentDialog").onclick = $("#cancelStudent").onclick = () => $("#studentDialog").close();
$("#studentForm").onsubmit = async e => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target));
  if (state.editingStudentId) {
    await api(`/api/students/${state.editingStudentId}`, { method: "PUT", body: JSON.stringify(payload) });
    toast("Đã cập nhật thông tin học sinh.");
  } else {
    await api("/api/students", { method: "POST", body: JSON.stringify(payload) });
    toast("Đã thêm học sinh mới!");
  }
  $("#studentDialog").close();
  loadAll();
};

$("#closeSessionDialog").onclick = $("#cancelSessionModal").onclick = () => $("#sessionDialog").close();
$("#sessionFormModal").onsubmit = async e => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target));
  await api(`/api/sessions/${state.editingSessionId}`, { method: "PUT", body: JSON.stringify(payload) });
  toast("Đã cập nhật buổi học!");
  $("#sessionDialog").close();
  loadAll();
};
$("#deleteSessionModalBtn").onclick = async () => {
  if (confirm("Xóa buổi học này?")) {
    await api(`/api/sessions/${state.editingSessionId}`, { method: "DELETE" });
    toast("Đã xóa buổi học.");
    $("#sessionDialog").close();
    loadAll();
  }
};

$("#notifBtn").onclick = e => {
  e.stopPropagation();
  $("#notifPanel").classList.toggle("hidden");
};
document.addEventListener("click", e => {
  if (!e.target.closest(".notif-wrap")) $("#notifPanel").classList.add("hidden");
});
$("#readAllNotif").onclick = async () => {
  await api("/api/notifications/read-all", { method: "POST" });
  loadAll();
};
$("#enableBrowserNotif").onclick = async () => {
  if (!("Notification" in window)) {
    toast("Trình duyệt không hỗ trợ thông báo desktop.", "warn");
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    toast("Đã bật thông báo nhắc lịch trên trình duyệt!");
    triggerBrowserReminders();
  } else {
    toast("Bạn đã từ chối quyền thông báo.", "warn");
  }
};

$("#month").value = todayIso().slice(0, 7);
$("#month").onchange = loadAll;

/* ---------- AI Chatbot ---------- */
let aiHistory = [];
const AI_WELCOME =
  "Xin chào! Tôi là Trợ lý AI của **Note Teacher**. Bạn có thể hỏi tôi về lịch dạy hôm nay, doanh thu tháng, học phí chưa thu, báo cáo phụ huynh — hoặc bất kỳ câu hỏi nào khác!";

function navigateFromAi(target) {
  const [tab, idStr] = target.split(":");
  if (tab === "classes") {
    if (idStr && state.classes.some(c => c.id === Number(idStr))) {
      state.selectedClassId = Number(idStr);
    }
    state.activeTab = "classes";
  } else if (tab === "report") {
    if (idStr && state.classes.some(c => c.id === Number(idStr))) {
      state.reportClassId = Number(idStr);
    }
    state.activeTab = "report";
  } else if (tab === "schedule" || tab === "students") {
    state.activeTab = tab;
  }
  renderCurrentTab();
  if (window.innerWidth <= 768) {
    $("#aiChatBox").classList.add("hidden");
    $("#aiFab").classList.remove("hidden");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderAiMessages() {
  const box = $("#aiMessages");
  if (!aiHistory.length) {
    box.innerHTML = `<div class="ai-msg model">${formatAiText(AI_WELCOME).html}</div>`;
    return;
  }
  box.innerHTML = aiHistory
    .map(m => {
      if (m.role === "user") {
        return `<div class="ai-msg user">${esc(m.text)}</div>`;
      }
      const { html, links } = formatAiText(m.text);
      const linksHtml = links.length
        ? `<div class="ai-nav-links">${links
            .map(
              l =>
                `<button type="button" class="ai-nav-link" data-ai-nav="${esc(l.target)}">→ ${esc(l.label)}</button>`
            )
            .join("")}</div>`
        : "";
      return `<div class="ai-msg model">${html}${linksHtml}</div>`;
    })
    .join("");
  box.scrollTop = box.scrollHeight;
}

function formatMathExpr(expr) {
  let s = esc(expr.trim());
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="frac"><span class="frac-num">$1</span><span class="frac-den">$2</span></span>');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  const reps = [
    [/\\approx/g, "≈"], [/\\times/g, "×"], [/\\div/g, "÷"], [/\\cdot/g, "·"],
    [/\\leq?/g, "≤"], [/\\geq?/g, "≥"], [/\\neq/g, "≠"], [/\\pm/g, "±"],
    [/\\infty/g, "∞"], [/\\to|\\rightarrow/g, "→"], [/\\log/g, "log"], [/\\ln/g, "ln"],
    [/\\sin/g, "sin"], [/\\cos/g, "cos"], [/\\tan/g, "tan"], [/\\pi/g, "π"],
  ];
  for (const [re, ch] of reps) s = s.replace(re, ch);
  s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>").replace(/\^([A-Za-z0-9]+)/g, "<sup>$1</sup>");
  s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>").replace(/_([A-Za-z0-9]+)/g, "<sub>$1</sub>");
  return `<span class="ai-math">${s}</span>`;
}

function formatAiText(raw) {
  const links = [];
  let text = String(raw || "").replace(/\[\[nav:([^|\]]+)\|([^\]]+)\]\]/g, (_, target, label) => {
    if (!links.some(x => x.target === target && x.label === label)) {
      links.push({ target: target.trim(), label: label.trim() });
    }
    return "";
  }).trim();

  const blocks = [];
  text = text.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (_, code) => {
    const idx = blocks.length;
    blocks.push(`<pre class="ai-code"><code>${esc(code.replace(/\n$/, ""))}</code></pre>`);
    return `\u0000BLK${idx}\u0000`;
  });

  const inlines = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlines.length;
    inlines.push(`<code class="ai-inline-code">${esc(code)}</code>`);
    return `\u0000INL${idx}\u0000`;
  });

  const maths = [];
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => {
    const idx = maths.length;
    maths.push(`<div style="margin:4px 0">${formatMathExpr(m)}</div>`);
    return `\u0000MTH${idx}\u0000`;
  });
  text = text.replace(/\$([^$\n]+?)\$/g, (_, m) => {
    const idx = maths.length;
    maths.push(formatMathExpr(m));
    return `\u0000MTH${idx}\u0000`;
  });

  let html = esc(text);
  html = html.replace(/^#{1,4}\s+(.+)$/gm, '<div class="ai-heading">$1</div>');
  html = html.replace(/^\s*[-*•]\s+(.+)$/gm, '<div class="ai-li">$1</div>');
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/\n/g, "<br>");
  html = html.replace(/(<br>)+(?=<div class="ai-(?:heading|li)">|\u0000BLK)/g, "");
  html = html.replace(/(<\/div>)(<br>)+/g, "$1");
  html = html.replace(/\u0000MTH(\d+)\u0000/g, (_, i) => maths[Number(i)] || "");
  html = html.replace(/\u0000INL(\d+)\u0000/g, (_, i) => inlines[Number(i)] || "");
  html = html.replace(/\u0000BLK(\d+)\u0000/g, (_, i) => blocks[Number(i)] || "");
  html = html.replace(/(<\/pre>)(<br>)+/g, "$1");
  return { html, links };
}

async function sendAiMessage(text) {
  const msg = text.trim();
  if (!msg) return;
  aiHistory.push({ role: "user", text: msg });
  renderAiMessages();

  const box = $("#aiMessages");
  const loadingEl = document.createElement("div");
  loadingEl.className = "ai-msg model loading";
  loadingEl.textContent = "Đang suy nghĩ...";
  box.appendChild(loadingEl);
  box.scrollTop = box.scrollHeight;
  $("#aiSendBtn").disabled = true;

  try {
    const res = await api("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        message: msg,
        month: monthVal(),
        history: aiHistory.slice(0, -1).slice(-8),
      }),
    });
    aiHistory.push({ role: "model", text: res.reply });
  } catch (err) {
    aiHistory.push({ role: "model", text: "Xin lỗi, hiện không gọi được AI: " + err.message });
  } finally {
    loadingEl.remove();
    $("#aiSendBtn").disabled = false;
    renderAiMessages();
  }
}

function syncAiViewport() {
  const box = $("#aiChatBox");
  if (!box) return;
  if (window.innerWidth <= 768 && !box.classList.contains("hidden") && window.visualViewport) {
    const vv = window.visualViewport;
    box.style.height = `${Math.round(vv.height)}px`;
    box.style.top = `${Math.round(vv.offsetTop)}px`;
    const msgs = $("#aiMessages");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  } else {
    box.style.height = "";
    box.style.top = "";
  }
}

window.visualViewport?.addEventListener("resize", syncAiViewport);
window.visualViewport?.addEventListener("scroll", syncAiViewport);
window.addEventListener("resize", syncAiViewport);

$("#aiFab").onclick = () => {
  $("#aiChatBox").classList.remove("hidden");
  $("#aiFab").classList.add("hidden");
  renderAiMessages();
  syncAiViewport();
  $("#aiInput").focus();
};
$("#aiCloseBtn").onclick = () => {
  $("#aiChatBox").classList.add("hidden");
  $("#aiFab").classList.remove("hidden");
  syncAiViewport();
};
$("#aiClearBtn").onclick = () => {
  aiHistory = [];
  renderAiMessages();
};
$("#aiForm").onsubmit = e => {
  e.preventDefault();
  const val = $("#aiInput").value;
  $("#aiInput").value = "";
  sendAiMessage(val);
};
$("#aiQuickPrompts").addEventListener("click", e => {
  const chip = e.target.closest("[data-prompt]");
  if (chip) sendAiMessage(chip.dataset.prompt);
});
$("#aiMessages").addEventListener("click", e => {
  const btn = e.target.closest("[data-ai-nav]");
  if (btn) navigateFromAi(btn.dataset.aiNav);
});

if (location.port === "5500") {
  toast("Bạn đang mở qua Live Server (cổng 5500) nên trang sẽ tự F5 khi lưu dữ liệu. Hãy mở trực tiếp http://127.0.0.1:8000 để mượt hoàn toàn!", "warn");
}

/* ---------- TAB 5: Class Quizzes, Exam Timer, Cute Game & History ---------- */
const SUBJECT_LIST = ["Toán", "Tiếng Anh", "Ngữ văn", "Vật lý", "Hóa học", "Sinh học", "Lịch sử & Địa lý", "Tin học", "Chung"];
let selectedQuizFiles = [];
let gameTimerId = null;
let examTimerId = null;

function stopWarmupGameTimer() {
  if (gameTimerId) {
    clearInterval(gameTimerId);
    gameTimerId = null;
  }
  if (examTimerId) {
    clearInterval(examTimerId);
    examTimerId = null;
  }
}

async function compressImageFile(file, maxDim = 1600, quality = 0.82) {
  const isImage = (file.type && file.type.startsWith("image/")) || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name || "");
  if (!isImage || file.size <= 350 * 1024) {
    return file;
  }
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (!width || !height) { resolve(file); return; }
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        blob => {
          if (!blob) { resolve(file); return; }
          const base = (file.name || "chup-anh").replace(/\.[^.]+$/, "");
          resolve(new File([blob], base + ".jpg", { type: "image/jpeg" }));
        },
        "image/jpeg",
        quality
      );
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

function normalizeCameraFiles(fileList) {
  const stamp = Date.now();
  return [...fileList].map((f, idx) => {
    const name = f.name || "";
    if (!name || /^image\.(jpe?g|png|heic|heif)$/i.test(name) || !/\.[a-z0-9]+$/i.test(name)) {
      const ext = (f.type && f.type.split("/")[1]) || "jpg";
      const safeExt = ext === "jpeg" ? "jpg" : ext.replace(/[^a-z0-9]/gi, "") || "jpg";
      return new File([f], `chup-anh-${stamp}-${idx + 1}.${safeExt}`, { type: f.type || "image/jpeg" });
    }
    return f;
  });
}

function launchFireworks() {
  const existing = document.getElementById("fireworksCanvas");
  if (existing) existing.remove();
  const canvas = document.createElement("canvas");
  canvas.id = "fireworksCanvas";
  canvas.className = "fireworks-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ["#0D9488", "#EC4899", "#F59E0B", "#3B82F6", "#10B981", "#8B5CF6"];
  const particles = [];
  const bursts = 5;
  for (let b = 0; b < bursts; b++) {
    const cx = canvas.width * (0.2 + 0.6 * Math.random());
    const cy = canvas.height * (0.2 + 0.4 * Math.random());
    for (let i = 0; i < 42; i++) {
      const ang = (Math.PI * 2 * i) / 42 + Math.random() * 0.2;
      const spd = 2 + Math.random() * 6;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.5,
        color: colors[(b + i) % colors.length],
        alpha: 1,
        size: 3 + Math.random() * 3,
      });
    }
  }

  let frame = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.alpha -= 0.015;
      if (p.alpha > 0) {
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    frame++;
    if (frame < 85) requestAnimationFrame(tick);
    else canvas.remove();
  }
  requestAnimationFrame(tick);
}

async function renderQuizTab() {
  stopWarmupGameTimer();
  if (!state.classes.length) {
    $("#appMain").innerHTML = `<div class="panel empty-state">Chưa có lớp học nào. Hãy tạo lớp trước để tải đề và mở trò chơi ôn tập cho lớp đó!</div>`;
    return;
  }

  if (!state.classes.some(c => c.id === state.quizClassId)) {
    state.quizClassId = state.selectedClassId || state.classes[0].id;
  }
  const cls = state.classes.find(c => c.id === state.quizClassId) || state.classes[0];
  if (!state.quizSubject) {
    state.quizSubject = SUBJECT_LIST.includes(cls.subject) ? cls.subject : (cls.subject || "Toán");
  }
  const subjectTabs = SUBJECT_LIST.includes(state.quizSubject)
    ? SUBJECT_LIST
    : [state.quizSubject, ...SUBJECT_LIST];

  $("#appMain").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div>
          <h2>Kho Đề, Quiz Cute &amp; Trò chơi ôn tập</h2>
          <span style="font-size:13px;color:var(--muted)">Mỗi lớp &amp; mỗi môn học có kho đề và lịch sử điểm riêng biệt, không bị lưu đè</span>
        </div>
        <select id="quizClassSelect" style="width:auto;min-width:210px;font-weight:700">
          ${state.classes.map(c => `<option value="${c.id}" ${c.id === cls.id ? "selected" : ""}>Lớp: ${esc(c.name)}</option>`).join("")}
        </select>
      </div>

      <div class="subject-tabs" id="quizSubjectTabs">
        ${subjectTabs
          .map(
            sub => `<button type="button" class="subject-tab ${sub === state.quizSubject ? "active" : ""}" data-subj="${esc(sub)}">${esc(sub)}</button>`
          )
          .join("")}
      </div>
    </div>
    <div id="quizWorkspace"><div class="panel empty-state">Đang tải bộ đề môn ${esc(state.quizSubject)} của lớp ${esc(cls.name)}...</div></div>
  `;

  $("#quizClassSelect").onchange = e => {
    state.quizClassId = Number(e.target.value);
    const nextCls = state.classes.find(c => c.id === state.quizClassId);
    if (nextCls?.subject) state.quizSubject = nextCls.subject;
    state.quizMode = "list";
    state.activeQuizId = null;
    renderQuizTab();
  };

  $("#quizSubjectTabs").addEventListener("click", e => {
    const btn = e.target.closest("[data-subj]");
    if (!btn) return;
    state.quizSubject = btn.dataset.subj;
    state.quizMode = "list";
    state.activeQuizId = null;
    renderQuizTab();
  });

  try {
    const subjParam = encodeURIComponent(state.quizSubject);
    const [quizzes, attempts, materials] = await Promise.all([
      api(`/api/quizzes?class_id=${cls.id}&subject=${subjParam}`),
      api(`/api/quiz-attempts?class_id=${cls.id}&subject=${subjParam}`),
      api(`/api/materials?class_id=${cls.id}&subject=${subjParam}`),
    ]);
    state.quizzes = quizzes;
    state.quizAttempts = attempts;
    state.materials = materials;
  } catch {
    state.quizzes = [];
    state.quizAttempts = [];
    state.materials = [];
  }
  renderQuizWorkspace(cls);
}

function renderFileChipsHtml() {
  if (!selectedQuizFiles.length) return "";
  return selectedQuizFiles
    .map((f, idx) => {
      const isImg = f.type && f.type.startsWith("image/");
      const thumb = isImg ? `<img class="file-chip-thumb" src="${URL.createObjectURL(f)}" alt="">` : `<span class="file-chip-icon">📄</span>`;
      return `
        <span class="file-chip">
          ${thumb}
          <span>${esc(f.name)}</span>
          <button type="button" class="file-chip-rm" data-rm-file="${idx}" aria-label="Xóa file">&times;</button>
        </span>`;
    })
    .join("");
}

function fmtDateTime(dtStr) {
  if (!dtStr) return "—";
  const [dPart, tPart] = String(dtStr).trim().split(/[ T]/);
  const dText = dPart && dPart.includes("-") ? dmy(dPart) : dPart;
  const tText = tPart ? tPart.slice(0, 5) : "";
  return tText ? `${dText} · ${tText}` : dText;
}

function renderQuizWorkspace(cls) {
  const ws = $("#quizWorkspace");
  if (!ws) return;

  if (state.quizMode === "play") {
    const qz = state.quizzes.find(x => x.id === state.activeQuizId);
    if (qz) {
      renderQuizPlayer(ws, cls, qz);
      return;
    }
  }
  if (state.quizMode === "game") {
    const qz = state.quizzes.find(x => x.id === state.activeQuizId);
    if (qz) {
      renderWarmupGame(ws, cls, qz);
      return;
    }
  }

  const examDecks = state.quizzes.filter(q => q.mode !== "quiz");
  const quizDecks = state.quizzes.filter(q => q.mode === "quiz");

  ws.innerHTML = `
    <div class="quiz-subtabs">
      <button type="button" class="quiz-subtab ${state.quizSubTab === "exams" ? "active" : ""}" data-qsub="exams">📝 Đề kiểm tra / Đề thi (${examDecks.length})</button>
      <button type="button" class="quiz-subtab ${state.quizSubTab === "quizzes" ? "active" : ""}" data-qsub="quizzes">✨ Kho Quiz &amp; Trò chơi (${quizDecks.length})</button>
      <button type="button" class="quiz-subtab ${state.quizSubTab === "materials" ? "active" : ""}" data-qsub="materials">📚 Kho Tài liệu &amp; Sách (${state.materials.length})</button>
      <button type="button" class="quiz-subtab ${state.quizSubTab === "history" ? "active" : ""}" data-qsub="history">📊 Lịch sử bài làm &amp; Điểm (${state.quizAttempts.length})</button>
    </div>

    ${
      state.quizSubTab === "history"
        ? renderQuizHistoryPanel(cls)
        : state.quizSubTab === "materials"
          ? renderMaterialsPanel(cls)
          : renderQuizDecksAndGeneratorHtml(cls, state.quizSubTab === "quizzes" ? "quiz" : "exam")
    }
  `;

  ws.querySelectorAll("[data-qsub]").forEach(b => {
    b.onclick = () => {
      state.quizSubTab = b.dataset.qsub;
      renderQuizWorkspace(cls);
    };
  });

  if (state.quizSubTab === "materials") {
    bindMaterialsEvents(cls);
    return;
  }

  if (state.quizSubTab === "history") {
    ws.querySelectorAll("[data-hfilter]").forEach(b => {
      b.onclick = () => {
        state.historyFilter = b.dataset.hfilter;
        renderQuizWorkspace(cls);
      };
    });
    ws.querySelectorAll("[data-del-attempt]").forEach(b => {
      b.onclick = async () => {
        if (confirm("Xóa bản ghi lịch sử làm bài này?")) {
          await api(`/api/quiz-attempts/${b.dataset.delAttempt}`, { method: "DELETE" });
          state.quizAttempts = state.quizAttempts.filter(x => x.id !== Number(b.dataset.delAttempt));
          renderQuizWorkspace(cls);
        }
      };
    });
    ws.querySelectorAll("[data-view-analysis]").forEach(b => {
      b.onclick = () => {
        const att = state.quizAttempts.find(x => x.id === Number(b.dataset.viewAnalysis));
        if (!att) return;
        let items = [];
        try { items = JSON.parse(att.analysis_json || "[]"); } catch {}
        const box = $("#historyAnalysisBox");
        if (!box) return;
        box.classList.remove("hidden");
        box.innerHTML = `
          <div class="panel-head">
            <h4>Chi tiết phân tích: ${esc(att.quiz_title)} (${esc(att.score_text)})</h4>
            <button type="button" class="btn btn-sm btn-ghost" onclick="this.closest('.analysis-box').classList.add('hidden')">Đóng</button>
          </div>
          ${renderAnalysisItemsHtml(items)}
        `;
        box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
    });
    return;
  }

  bindQuizGeneratorEvents(cls, state.quizSubTab === "quizzes" ? "quiz" : "exam");
}

function renderMaterialsPanel(cls) {
  return `
    <form class="panel" id="materialUploadForm">
      <div class="panel-head">
        <div>
          <h3>Lưu Tài liệu, Sách &amp; Đề gốc vào Kho — ${esc(cls.name)} · ${esc(state.quizSubject)}</h3>
          <span style="font-size:12px;color:var(--muted)">Lưu một lần để dùng tạo nhiều đề khác nhau bất cứ lúc nào mà không cần kéo lại từ máy</span>
        </div>
      </div>

      <div class="quiz-dropzone" id="matDropZone">
        <input type="file" id="matFileInput" class="sr-file-input" multiple accept=".txt,.md,.csv,.json,.docx,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif">
        <strong>Kéo thả sách, PDF, file Word hoặc ảnh đề vào đây</strong>
        <span>Hỗ trợ .pdf, .docx, .txt, .md, ảnh chụp trang sách / đề gốc</span>
      </div>

      <div class="upload-actions-row">
        <input type="file" id="matCameraInput" class="sr-file-input" accept="image/*" capture="environment">
        <label for="matCameraInput" class="btn btn-sm btn-soft" id="matCameraBtn" role="button">📷 Chụp ảnh trang sách</label>
      </div>
      <div class="file-chips-list" id="matFileChips"></div>

      <div class="quiz-gen-grid" style="grid-template-columns:1fr">
        <label>Tên tài liệu / sách (tùy chọn, mặc định lấy tên file)
          <input id="matTitleInput" placeholder="VD: Sách bài tập Toán 6 - Chương 5">
        </label>
      </div>

      <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:var(--ink-2);margin-top:10px">
        Hoặc dán văn bản / ghi chú tài liệu (tùy chọn)
        <textarea id="matRawText" rows="3" placeholder="Dán nội dung sách, từ vựng hoặc đề cương cần lưu trữ..."></textarea>
      </label>

      <div style="display:flex;justify-content:flex-end;margin-top:12px">
        <button type="submit" class="btn btn-primary" id="matUploadBtn">💾 Lưu vào Kho Tài liệu</button>
      </div>
    </form>

    <div class="panel">
      <div class="panel-head">
        <h3>Kho Tài liệu &amp; Sách đã lưu (${state.materials.length})</h3>
      </div>
      ${
        state.materials.length
          ? `<div class="quiz-list-grid">
              ${state.materials
                .map(m => {
                  const kb = m.file_size ? `${Math.max(1, Math.round(m.file_size / 1024))} KB` : "";
                  return `
                  <div class="quiz-card">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">
                        <span class="tag scheduled">${m.has_file ? "📎 PDF / Ảnh" : "📄 Văn bản"}</span>
                        <span style="font-size:11px;color:var(--muted)">${kb}</span>
                      </div>
                      <h4>${esc(m.title)}</h4>
                      <div class="quiz-card-meta" style="margin-top:4px">
                        ${m.file_name ? `File: ${esc(m.file_name)}<br>` : ""}
                        🕒 Lưu lúc: <strong>${esc(fmtDateTime(m.created_at))}</strong>
                      </div>
                    </div>
                    <div class="quiz-card-actions">
                      <button type="button" class="btn btn-sm btn-primary" data-mat-exam="${m.id}">📝 Tạo Đề thi mới</button>
                      <button type="button" class="btn btn-sm btn-soft" data-mat-quiz="${m.id}">✨ Tạo Quiz mới</button>
                      <button type="button" class="btn btn-sm btn-danger-ghost" data-del-mat="${m.id}">Xóa</button>
                    </div>
                  </div>`;
                })
                .join("")}
            </div>`
          : `<div class="empty-state">Chưa có tài liệu nào trong kho của môn ${esc(state.quizSubject)} lớp ${esc(cls.name)}.</div>`
      }
    </div>
  `;
}

function bindMaterialsEvents(cls) {
  let matFiles = [];
  const renderMatChips = () => {
    $("#matFileChips").innerHTML = matFiles
      .map((f, i) => `<span class="file-chip"><span class="file-chip-icon">📚</span><span>${esc(f.name)}</span><button type="button" class="file-chip-rm" data-rm-mat="${i}">&times;</button></span>`)
      .join("");
  };
  const addMatFiles = list => {
    for (const f of list) {
      if (!matFiles.some(x => x.name === f.name && x.size === f.size)) matFiles.push(f);
    }
    renderMatChips();
  };

  const dz = $("#matDropZone");
  const fi = $("#matFileInput");
  const cam = $("#matCameraInput");
  dz.onclick = () => fi.click();
  fi.onchange = () => { if (fi.files?.length) addMatFiles([...fi.files]); fi.value = ""; };
  cam.onchange = () => { if (cam.files?.length) addMatFiles(normalizeCameraFiles(cam.files)); cam.value = ""; };
  dz.ondragover = e => { e.preventDefault(); dz.classList.add("dragover"); };
  dz.ondragleave = () => dz.classList.remove("dragover");
  dz.ondrop = e => { e.preventDefault(); dz.classList.remove("dragover"); if (e.dataTransfer.files?.length) addMatFiles(e.dataTransfer.files); };

  $("#matFileChips").onclick = e => {
    const rm = e.target.closest("[data-rm-mat]");
    if (rm) { matFiles.splice(Number(rm.dataset.rmMat), 1); renderMatChips(); }
  };

  $("#materialUploadForm").onsubmit = async e => {
    e.preventDefault();
    const rawText = $("#matRawText").value.trim();
    if (!matFiles.length && !rawText) {
      toast("Vui lòng chọn file/ảnh hoặc nhập nội dung tài liệu.", "warn");
      return;
    }
    const btn = $("#matUploadBtn");
    btn.disabled = true;
    btn.textContent = "Đang lưu vào kho...";
    try {
      const fd = new FormData();
      fd.append("class_id", String(cls.id));
      fd.append("subject", state.quizSubject);
      fd.append("title", $("#matTitleInput").value.trim());
      fd.append("raw_text", rawText);
      for (const f of matFiles) {
        fd.append("files", await compressImageFile(f));
      }
      const r = await fetch((typeof API_BASE !== "undefined" ? API_BASE : "") + "/api/materials", { method: "POST", body: fd });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.detail || "Không lưu được tài liệu");
      }
      toast("Đã lưu tài liệu vào Kho!");
      state.materials = await api(`/api/materials?class_id=${cls.id}&subject=${encodeURIComponent(state.quizSubject)}`);
      renderQuizWorkspace(cls);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "💾 Lưu vào Kho Tài liệu";
    }
  };

  const ws = $("#quizWorkspace");
  ws.querySelectorAll("[data-mat-exam]").forEach(b => {
    b.onclick = () => {
      state.pendingMaterialId = Number(b.dataset.matExam);
      state.quizSubTab = "exams";
      renderQuizWorkspace(cls);
      toast("Đã chọn tài liệu từ kho! Hãy chọn số câu rồi bấm Tạo Đề thi.");
    };
  });
  ws.querySelectorAll("[data-mat-quiz]").forEach(b => {
    b.onclick = () => {
      state.pendingMaterialId = Number(b.dataset.matQuiz);
      state.quizSubTab = "quizzes";
      renderQuizWorkspace(cls);
      toast("Đã chọn tài liệu từ kho! Hãy chọn số câu rồi bấm Tạo Quiz Cute.");
    };
  });
  ws.querySelectorAll("[data-del-mat]").forEach(b => {
    b.onclick = async () => {
      if (confirm("Xóa tài liệu này khỏi kho?")) {
        await api(`/api/materials/${b.dataset.delMat}`, { method: "DELETE" });
        state.materials = state.materials.filter(x => x.id !== Number(b.dataset.delMat));
        toast("Đã xóa tài liệu.");
        renderQuizWorkspace(cls);
      }
    };
  });
}

function renderQuizHistoryPanel(cls) {
  const filtered = state.quizAttempts.filter(a => {
    if (state.historyFilter === "all") return true;
    return a.mode === state.historyFilter;
  });
  const examCount = state.quizAttempts.filter(a => a.mode !== "game").length;
  const gameCount = state.quizAttempts.filter(a => a.mode === "game").length;

  return `
    <div class="panel">
      <div class="panel-head">
        <div>
          <h3>Lịch sử bài làm &amp; Điểm — Lớp ${esc(cls.name)} · Môn ${esc(state.quizSubject)}</h3>
          <span style="font-size:12px;color:var(--muted)">Ghi rõ ngày giờ nộp bài để dễ phân biệt từng lần làm</span>
        </div>
        <div class="session-filter-tabs">
          <button type="button" class="session-filter-btn ${state.historyFilter === "all" ? "active" : ""}" data-hfilter="all">Tất cả (${state.quizAttempts.length})</button>
          <button type="button" class="session-filter-btn ${state.historyFilter === "exam" ? "active" : ""}" data-hfilter="exam">📝 Đề thi (${examCount})</button>
          <button type="button" class="session-filter-btn ${state.historyFilter === "game" ? "active" : ""}" data-hfilter="game">✨ Quiz &amp; Trò chơi (${gameCount})</button>
        </div>
      </div>
      <div id="historyAnalysisBox" class="analysis-box hidden" style="margin-bottom:14px"></div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tên Đề / Quiz</th>
              <th>Loại</th>
              <th>Số câu đúng</th>
              <th>Điểm</th>
              <th>Thời gian làm</th>
              <th>Ngày giờ làm bài</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${
              filtered.length
                ? filtered
                    .map(a => {
                      const mins = Math.floor((a.duration_sec || 0) / 60);
                      const secs = (a.duration_sec || 0) % 60;
                      const durText = mins ? `${mins}p ${secs}s` : `${secs}s`;
                      return `
                      <tr>
                        <td><strong>${esc(a.quiz_title)}</strong></td>
                        <td><span class="tag ${a.mode === "game" ? "makeup" : "scheduled"}">${a.mode === "game" ? "Quiz & Trò chơi" : "Đề thi"}</span></td>
                        <td><strong>${a.correct_count}/${a.total_count}</strong></td>
                        <td><strong style="color:var(--primary-dark)">${esc(a.score_text)}</strong></td>
                        <td>${durText}</td>
                        <td><strong>${esc(fmtDateTime(a.created_at))}</strong></td>
                        <td class="td-actions">
                          ${a.analysis_json ? `<button type="button" class="btn btn-sm btn-soft" data-view-analysis="${a.id}">Phân tích</button>` : ""}
                          <button type="button" class="btn btn-sm btn-danger-ghost" data-del-attempt="${a.id}">Xóa</button>
                        </td>
                      </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="7" class="empty-state">Mục này chưa có lịch sử bài làm nào.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderQuizDecksAndGeneratorHtml(cls, defaultMode = "exam") {
  const isQuizSection = defaultMode === "quiz";
  const decks = state.quizzes.filter(q => (isQuizSection ? q.mode === "quiz" : q.mode !== "quiz"));
  const reusable = state.quizzes.filter(q => q.has_source);
  const today = todayIso();

  return `
    <form class="panel" id="quizGenForm">
      <div class="panel-head">
        <h3>${isQuizSection ? `Tạo Quiz Cute &amp; Trò chơi mới — ${esc(cls.name)} · ${esc(state.quizSubject)}` : `Tạo Đề kiểm tra / Đề thi mới — ${esc(cls.name)} · ${esc(state.quizSubject)}`}</h3>
      </div>

      <div class="quiz-dropzone" id="quizDropZone">
        <input type="file" id="quizFileInput" class="sr-file-input" multiple accept=".txt,.md,.csv,.json,.docx,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif">
        <strong>Kéo thả nhiều file vào đây hoặc bấm để chọn từ thư mục</strong>
        <span>Hỗ trợ .docx, .pdf, .txt, .md, hoặc ảnh chụp đề / bảng từ vựng (tự động lưu vào Kho Tài liệu)</span>
      </div>

      <div class="upload-actions-row">
        <input type="file" id="quizCameraInput" class="sr-file-input" accept="image/*" capture="environment">
        <input type="file" id="quizImageInput" class="sr-file-input" multiple accept="image/*">
        <label for="quizCameraInput" class="btn btn-sm btn-soft" id="quizCameraBtn" role="button">📷 Chụp ảnh đề / từ vựng</label>
        <label for="quizImageInput" class="btn btn-sm btn-ghost" id="quizImageBtn" role="button">🖼️ Gửi ảnh từ thư viện</label>
        ${
          state.materials.length
            ? `<select id="quizReuseSelect" style="width:auto;max-width:310px;font-size:12px;font-weight:600">
                <option value="">📚 Lấy từ Kho Tài liệu (${state.materials.length} file)...</option>
                ${state.materials.map(m => `<option value="mat:${m.id}">📚 ${esc(m.title)}${m.file_name && m.file_name !== m.title ? ` (${esc(m.file_name)})` : ""}</option>`).join("")}
              </select>`
            : ""
        }
      </div>
      <div class="file-chips-list" id="quizFileChips">${renderFileChipsHtml()}</div>

      <div class="mode-switch-row" id="quizModeSwitch">
        <button type="button" class="mode-option ${!isQuizSection ? "active" : ""}" data-gen-mode="exam">
          <strong>📝 Tạo Đề thi / Kiểm tra</strong>
          <span>Lưu vào Kho Đề thi, có đồng hồ bấm giờ &amp; ngày thi</span>
        </button>
        <button type="button" class="mode-option ${isQuizSection ? "active" : ""}" data-gen-mode="quiz">
          <strong>✨ Tạo Quiz Cute (Vừa học vừa chơi)</strong>
          <span>Lưu vào Kho Quiz &amp; Trò chơi để ôn tập sinh động</span>
        </button>
      </div>

      <div class="mode-switch-row" id="quizScopeSwitch" style="margin-top:8px">
        <button type="button" class="mode-option active" data-gen-scope="full">
          <strong>💯 Full theo file / ảnh</strong>
          <span>Lấy toàn bộ câu hỏi hoặc từ vựng có trong đề đã gửi</span>
        </button>
        <button type="button" class="mode-option" data-gen-scope="custom">
          <strong>🎛️ Tùy chọn số câu</strong>
          <span>Tự điền số câu Trắc nghiệm, Đúng/Sai, Tự luận tùy thích</span>
        </button>
      </div>

      <div class="quiz-gen-grid" style="grid-template-columns:2fr 1fr 1fr">
        <label>Tên bộ đề / bài ôn tập
          <input id="quizTitleInput" placeholder="${isQuizSection ? `VD: Quiz Từ vựng Unit 3 - ${esc(cls.name)}` : `VD: Đề kiểm tra 45 phút - ${esc(cls.name)}`}">
        </label>
        <label>${isQuizSection ? "Ngày ôn tập" : "Ngày làm đề (dự kiến)"}
          <input id="quizTargetDate" type="date" value="${today}">
        </label>
        <label id="quizTimeWrap">Thời gian làm bài (phút, 0 = KGH)
          <input id="quizTimeLimit" type="number" min="0" max="180" value="${isQuizSection ? 15 : 45}">
        </label>
      </div>

      <div class="quiz-gen-grid hidden" id="quizCustomCountsWrap" style="grid-template-columns:repeat(3, 1fr)">
        <label>Số câu Trắc nghiệm
          <input id="quizMcqCount" type="number" min="0" max="100" value="10">
        </label>
        <label>Số câu Đúng/Sai
          <input id="quizTfCount" type="number" min="0" max="50" value="4">
        </label>
        <label>Số câu Tự luận
          <input id="quizEssayCount" type="number" min="0" max="30" value="2">
        </label>
        <label class="random-pick-toggle" style="grid-column:1 / -1">
          <input type="checkbox" id="quizRandomCheck" checked>
          <span>🎲 <strong>Random câu mới</strong> — Chọn ngẫu nhiên câu khác, tránh lặp lại các câu đã tạo ở những đề trước từ cùng tài liệu</span>
        </label>
      </div>

      <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:var(--ink-2);margin-top:10px">
        Yêu cầu riêng cho AI (tùy chọn)
        <input id="quizCustomPrompt" placeholder="VD: Tạo quiz cute giúp học thuộc toàn bộ từ vựng tiếng Anh trong ảnh, kèm ví dụ dễ nhớ...">
      </label>

      <label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:var(--ink-2);margin-top:10px">
        Hoặc dán thêm nội dung đề bài / danh sách từ vựng (tùy chọn)
        <textarea id="quizRawText" rows="3" placeholder="Dán đề bài hoặc danh sách từ vựng nếu không dùng file/ảnh..."></textarea>
      </label>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button type="submit" class="btn btn-primary" id="quizGenBtn">${isQuizSection ? "Tạo Quiz Cute bằng AI" : "Tạo Đề thi bằng AI"}</button>
      </div>
    </form>

    <div class="panel">
      <div class="panel-head">
        <h3>${isQuizSection ? `Kho Quiz &amp; Trò chơi — ${esc(cls.name)} · ${esc(state.quizSubject)} (${decks.length})` : `Kho Đề kiểm tra / Đề thi — ${esc(cls.name)} · ${esc(state.quizSubject)} (${decks.length})`}</h3>
      </div>
      ${
        decks.length
          ? `<div class="quiz-list-grid">
              ${decks
                .map(q => {
                  const mcqLen = q.quiz?.mcq?.length || 0;
                  const tfLen = q.quiz?.tf?.length || 0;
                  const essayLen = q.quiz?.essay?.length || 0;
                  const isQuiz = q.mode === "quiz";
                  const targetD = q.target_date ? dmy(q.target_date) : "";
                  const createdD = fmtDateTime(q.created_at);
                  return `
                  <div class="quiz-card">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">
                        <span class="tag ${isQuiz ? "makeup" : "scheduled"}">${isQuiz ? "Quiz Cute" : `Đề thi (${q.time_limit_min || 0}p)`}</span>
                        ${targetD ? `<span class="tag done">📆 ${isQuiz ? "Ngày ôn" : "Ngày làm"}: ${esc(targetD)}</span>` : ""}
                      </div>
                      <h4>${esc(q.title)}</h4>
                      <div class="quiz-card-meta" style="margin-top:4px">
                        🕒 Tạo lúc: <strong>${esc(createdD)}</strong><br>
                        ${q.source_name ? `File: ${esc(q.source_name)} · ` : ""}
                        ${mcqLen} Trắc nghiệm · ${tfLen} Đúng/Sai · ${essayLen} Tự luận
                      </div>
                    </div>
                    <div class="quiz-card-actions">
                      <button type="button" class="btn btn-sm btn-primary" data-play-quiz="${q.id}">${isQuiz ? "Làm Quiz" : "Làm đề thi"}</button>
                      <button type="button" class="btn btn-sm btn-soft" data-play-game="${q.id}">Chơi Trò chơi</button>
                      ${q.has_source ? `<button type="button" class="btn btn-sm btn-ghost" data-reuse-quiz="${q.id}">♻️ Tạo mới từ file này</button>` : ""}
                      <button type="button" class="btn btn-sm btn-danger-ghost" data-del-quiz="${q.id}">Xóa</button>
                    </div>
                  </div>`;
                })
                .join("")}
            </div>`
          : `<div class="empty-state">${isQuizSection ? "Chưa có bộ Quiz nào" : "Chưa có Đề kiểm tra nào"} cho môn ${esc(state.quizSubject)} của lớp ${esc(cls.name)}.</div>`
      }
    </div>
  `;
}

function bindQuizGeneratorEvents(cls, defaultMode = "exam") {
  const ws = $("#quizWorkspace");
  let genMode = defaultMode;
  let genScope = state.pendingMaterialId ? "custom" : "full";
  let reuseQuizId = null;
  let reuseMaterialId = state.pendingMaterialId || null;
  state.pendingMaterialId = null;

  const renderChips = () => {
    let html = renderFileChipsHtml();
    if (reuseMaterialId) {
      const mat = state.materials.find(x => x.id === reuseMaterialId);
      if (mat) {
        html =
          `<span class="file-chip" style="border-color:var(--primary);background:var(--primary-soft)">
            <span class="file-chip-icon">📚</span>
            <span>Từ kho: ${esc(mat.title)} (tạo câu mới không trùng)</span>
            <button type="button" class="file-chip-rm" id="clearReuseBtn" aria-label="Bỏ chọn">&times;</button>
          </span>` + html;
      }
    } else if (reuseQuizId) {
      const rq = state.quizzes.find(x => x.id === reuseQuizId);
      if (rq) {
        html =
          `<span class="file-chip" style="border-color:var(--accent);background:#FFFBEB">
            <span class="file-chip-icon">♻️</span>
            <span>Dùng lại file: ${esc(rq.source_name || rq.title)} (tạo câu mới không trùng)</span>
            <button type="button" class="file-chip-rm" id="clearReuseBtn" aria-label="Bỏ chọn">&times;</button>
          </span>` + html;
      }
    }
    $("#quizFileChips").innerHTML = html;
    $("#clearReuseBtn")?.addEventListener("click", () => {
      reuseQuizId = null;
      reuseMaterialId = null;
      if ($("#quizReuseSelect")) $("#quizReuseSelect").value = "";
      renderChips();
    });
  };

  if (reuseMaterialId) {
    if ($("#quizReuseSelect")) $("#quizReuseSelect").value = `mat:${reuseMaterialId}`;
    $("#quizScopeSwitch").querySelectorAll("[data-gen-scope]").forEach(x => x.classList.toggle("active", x.dataset.genScope === "custom"));
    $("#quizCustomCountsWrap").classList.remove("hidden");
    renderChips();
  }

  const addFiles = fileList => {
    for (const f of fileList) {
      if (!selectedQuizFiles.some(x => x.name === f.name && x.size === f.size)) {
        selectedQuizFiles.push(f);
      }
    }
    renderChips();
  };

  $("#quizReuseSelect")?.addEventListener("change", e => {
    const val = e.target.value;
    reuseQuizId = null;
    reuseMaterialId = null;
    if (val.startsWith("mat:")) reuseMaterialId = Number(val.slice(4));
    else if (val.startsWith("quiz:")) reuseQuizId = Number(val.slice(5));
    renderChips();
  });

  const dz = $("#quizDropZone");
  const fi = $("#quizFileInput");
  const cam = $("#quizCameraInput");
  const img = $("#quizImageInput");
  dz.onclick = () => fi.click();

  fi.onchange = () => { if (fi.files?.length) addFiles([...fi.files]); fi.value = ""; };
  cam.onchange = () => { if (cam.files?.length) addFiles(normalizeCameraFiles(cam.files)); cam.value = ""; };
  img.onchange = () => { if (img.files?.length) addFiles(normalizeCameraFiles(img.files)); img.value = ""; };

  dz.ondragover = e => { e.preventDefault(); dz.classList.add("dragover"); };
  dz.ondragleave = () => dz.classList.remove("dragover");
  dz.ondrop = e => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
  };

  $("#quizFileChips").addEventListener("click", e => {
    const rm = e.target.closest("[data-rm-file]");
    if (rm) {
      selectedQuizFiles.splice(Number(rm.dataset.rmFile), 1);
      renderChips();
    }
  });

  $("#quizModeSwitch").addEventListener("click", e => {
    const btn = e.target.closest("[data-gen-mode]");
    if (!btn) return;
    genMode = btn.dataset.genMode;
    $("#quizModeSwitch").querySelectorAll("[data-gen-mode]").forEach(b => b.classList.toggle("active", b === btn));
  });

  $("#quizScopeSwitch").addEventListener("click", e => {
    const btn = e.target.closest("[data-gen-scope]");
    if (!btn) return;
    genScope = btn.dataset.genScope;
    $("#quizScopeSwitch").querySelectorAll("[data-gen-scope]").forEach(b => b.classList.toggle("active", b === btn));
    $("#quizCustomCountsWrap").classList.toggle("hidden", genScope !== "custom");
  });

  $("#quizGenForm").onsubmit = async e => {
    e.preventDefault();
    const rawText = $("#quizRawText").value.trim();
    if (!selectedQuizFiles.length && !rawText && !reuseQuizId && !reuseMaterialId) {
      toast("Vui lòng kéo thả file, chọn tài liệu trong kho, chụp ảnh hoặc dán nội dung đề.", "warn");
      return;
    }

    const btn = $("#quizGenBtn");
    btn.disabled = true;
    btn.textContent = "Đang tối ưu ảnh & gửi AI...";

    try {
      const fd = new FormData();
      fd.append("class_id", String(cls.id));
      fd.append("subject", state.quizSubject);
      fd.append("title", $("#quizTitleInput").value.trim());
      fd.append("mode", genMode);
      fd.append("target_date", $("#quizTargetDate").value || todayIso());
      fd.append("scope", genScope);
      fd.append("time_limit_min", $("#quizTimeLimit").value || (genMode === "quiz" ? "15" : "45"));
      fd.append("custom_prompt", $("#quizCustomPrompt").value.trim());
      fd.append("raw_text", rawText);
      if (reuseQuizId) fd.append("reuse_quiz_id", String(reuseQuizId));
      if (reuseMaterialId) fd.append("material_id", String(reuseMaterialId));
      fd.append("mcq_count", $("#quizMcqCount").value || "10");
      fd.append("tf_count", $("#quizTfCount").value || "4");
      fd.append("essay_count", $("#quizEssayCount").value || "2");
      fd.append("random_new", $("#quizRandomCheck")?.checked ? "1" : "0");

      for (const f of selectedQuizFiles) {
        const readyFile = await compressImageFile(f);
        fd.append("files", readyFile);
      }

      btn.textContent = "AI đang đọc ảnh & tạo bộ đề...";
      const r = await fetch((typeof API_BASE !== "undefined" ? API_BASE : "") + "/api/quizzes/generate", {
        method: "POST",
        body: fd,
      });
      if (!r.ok) {
        const err = await r.json().catch(() => null);
        const msg = err?.detail || `Lỗi máy chủ (${r.status}). Nếu bạn gửi quá nhiều ảnh nặng, hãy thử chia làm 2 lần.`;
        throw new Error(msg);
      }
      const created = await r.json();
      selectedQuizFiles = [];
      toast(`Đã tạo xong cho lớp ${cls.name} (${state.quizSubject})!`);
      state.quizzes.unshift(created);
      api(`/api/materials?class_id=${cls.id}&subject=${encodeURIComponent(state.quizSubject)}`).then(m => { state.materials = m; }).catch(() => {});
      state.quizSubTab = created.mode === "quiz" ? "quizzes" : "exams";
      state.activeQuizId = created.id;
      state.quizMode = created.mode === "quiz" ? "game" : "play";
      renderQuizWorkspace(cls);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Tạo Đề / Quiz bằng AI";
    }
  };

  ws.querySelectorAll("[data-play-quiz]").forEach(b => {
    b.onclick = () => {
      state.activeQuizId = Number(b.dataset.playQuiz);
      state.quizMode = "play";
      renderQuizWorkspace(cls);
    };
  });
  ws.querySelectorAll("[data-play-game]").forEach(b => {
    b.onclick = () => {
      state.activeQuizId = Number(b.dataset.playGame);
      state.quizMode = "game";
      renderQuizWorkspace(cls);
    };
  });
  ws.querySelectorAll("[data-reuse-quiz]").forEach(b => {
    b.onclick = () => {
      reuseQuizId = Number(b.dataset.reuseQuiz);
      reuseMaterialId = null;
      if ($("#quizReuseSelect")) $("#quizReuseSelect").value = `quiz:${reuseQuizId}`;
      // Switch to custom count so user can pick e.g. 15 new questions right away
      genScope = "custom";
      $("#quizScopeSwitch").querySelectorAll("[data-gen-scope]").forEach(x => x.classList.toggle("active", x.dataset.genScope === "custom"));
      $("#quizCustomCountsWrap").classList.remove("hidden");
      renderChips();
      $("#quizGenForm").scrollIntoView({ behavior: "smooth", block: "start" });
      toast("Đã chọn lại file gốc! Hãy chỉnh số câu muốn tạo thêm rồi bấm Tạo Đề / Quiz.");
    };
  });

  ws.querySelectorAll("[data-del-quiz]").forEach(b => {
    b.onclick = async () => {
      if (confirm("Xóa bộ đề này?")) {
        await api(`/api/quizzes/${b.dataset.delQuiz}`, { method: "DELETE" });
        state.quizzes = state.quizzes.filter(x => x.id !== Number(b.dataset.delQuiz));
        toast("Đã xóa bộ đề.");
        renderQuizWorkspace(cls);
      }
    };
  });
}

function renderAnalysisItemsHtml(items) {
  if (!items || !items.length) return `<div style="font-size:13px;color:var(--muted)">Không có câu trắc nghiệm/đúng sai để phân tích.</div>`;
  const okItems = items.filter(x => x.isCorrect);
  const badItems = items.filter(x => !x.isCorrect);
  return `
    <div class="analysis-summary">
      <div class="analysis-stat"><b style="color:var(--success)">${okItems.length}</b><span>Câu làm đúng</span></div>
      <div class="analysis-stat"><b style="color:var(--danger)">${badItems.length}</b><span>Câu làm sai / bỏ trống</span></div>
      <div class="analysis-stat"><b style="color:var(--primary-dark)">${items.length ? Math.round((okItems.length / items.length) * 100) : 0}%</b><span>Tỷ lệ chính xác</span></div>
    </div>
    <div class="analysis-list">
      ${items
        .map(
          (it, idx) => `
        <div class="analysis-item ${it.isCorrect ? "ok" : "bad"}">
          <div><strong>${it.isCorrect ? "✓ Đúng" : "✕ Sai"} · Câu ${idx + 1}:</strong> ${fmtMath(it.q)}</div>
          <div style="margin-top:4px;font-size:12px">
            Bạn chọn: <strong>${fmtMath(it.pickedText)}</strong> · Đáp án đúng: <strong style="color:var(--success)">${fmtMath(it.correctText)}</strong>
          </div>
          ${it.explain ? `<div style="margin-top:3px;font-size:12px;color:var(--muted)">Giải thích: ${fmtMath(it.explain)}</div>` : ""}
        </div>`
        )
        .join("")}
    </div>
  `;
}

function fmtMath(t) {
  let s = esc(t ?? "");
  const makeFrac = (num, den) => `<span class="frac"><span class="frac-num">${num}</span><span class="frac-den">${den}</span></span>`;
  // 1. LaTeX \frac{a}{b}
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, n, d) => makeFrac(n.trim(), d.trim()));
  // 2. Fractions wrapped in outer parentheses like (-4/5) or (15/16)
  s = s.replace(/\(\s*(-?[A-Za-z0-9.,]+)\s*\/\s*(-?[A-Za-z0-9.,]+)\s*\)/g, (full, num, den) => {
    if (/^\d{4}$/.test(den)) return full;
    const frac = makeFrac(num, den);
    return num.startsWith("-") || den.startsWith("-") ? `(${frac})` : frac;
  });
  // 3. Fractions with individually parenthesized numerator/denominator like (-4)/(5) or (n + 1)/(n + 2)
  s = s.replace(/(?<![:\w\/])(\([^()\n]+\)|-?[A-Za-z0-9.,]+)\s*\/\s*(\([^()\n]+\)|-?[A-Za-z0-9.,]+)(?![\w\/])/g, (full, num, den) => {
    const cleanN = num.startsWith("(") && num.endsWith(")") ? num.slice(1, -1) : num;
    const cleanD = den.startsWith("(") && den.endsWith(")") ? den.slice(1, -1) : den;
    if (/^\d{4}$/.test(cleanD)) return full;
    return makeFrac(cleanN, cleanD);
  });
  // 4. Clean multiplication sign between math terms/fractions
  s = s.replace(/\s\*\s/g, " × ");
  return s;
}

function fmtEssay(t) {
  const html = fmtMath(t);
  const parts = html.split(/(?:^|(?<=[\s:;.]))(?=[a-e]\)\s)/i);
  if (parts.length <= 1) return html;
  return parts
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => {
      const m = p.match(/^([a-e]\))\s*([\s\S]*)$/i);
      if (m) {
        return `<div class="essay-sub-line"><strong>${m[1]}</strong> ${m[2]}</div>`;
      }
      return `<div class="essay-stem-line">${p}</div>`;
    })
    .join("");
}

function renderQuizPlayer(ws, cls, qz) {
  stopWarmupGameTimer();
  const mcq = qz.quiz?.mcq || [];
  const tf = qz.quiz?.tf || [];
  const essay = qz.quiz?.essay || [];
  const letters = ["A", "B", "C", "D"];
  const subLetters = ["a", "b", "c", "d"];
  const limitMin = Number(qz.time_limit_min) || 0;
  let remainingSec = limitMin > 0 ? limitMin * 60 : 0;
  let elapsedSec = 0;
  let graded = false;

  const fmtClock = sec => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

  // Build unified question list for the corner navigator
  const navItems = [];
  mcq.forEach((_, i) => navItems.push({ num: navItems.length + 1, id: `q-mcq-${i}`, type: "mcq", idx: i }));
  tf.forEach((_, i) => navItems.push({ num: navItems.length + 1, id: `q-tf-${i}`, type: "tf", idx: i }));
  essay.forEach((_, i) => navItems.push({ num: navItems.length + 1, id: `q-essay-${i}`, type: "essay", idx: i }));

  ws.innerHTML = `
    <div class="panel" style="margin-bottom:14px">
      <div class="panel-head" style="margin-bottom:10px">
        <div>
          <h2 style="margin:0">${esc(qz.title)}</h2>
          <span style="font-size:13px;color:var(--muted)">Lớp: ${esc(cls.name)} · Môn: ${esc(qz.subject || state.quizSubject)} · ${mcq.length} Trắc nghiệm · ${tf.length} Đúng/Sai · ${essay.length} Tự luận</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-sm btn-soft" id="switchToGameBtn">Chơi Trò chơi</button>
          <button type="button" class="btn btn-sm btn-ghost" id="downloadQuizHtmlBtn">Tải file Đề HTML</button>
          <button type="button" class="btn btn-sm btn-ghost" id="backToQuizListBtn">← Quay lại kho đề</button>
        </div>
      </div>

      <div class="exam-timer-bar" style="position:static;margin-bottom:0">
        <span>${limitMin > 0 ? `⏱ Đề thi bấm giờ (${limitMin} phút)` : "⏱ Đang tính thời gian làm bài"}</span>
        <span class="exam-timer-clock" id="examClock">${limitMin > 0 ? fmtClock(remainingSec) : "00:00"}</span>
      </div>
    </div>

    <div id="quizScoreBanner" class="map-stats hidden"></div>
    <div id="quizAnalysisBox" class="analysis-box hidden" style="margin-bottom:14px"></div>

    <div class="exam-layout">
      <div class="exam-paper">
        ${
          mcq.length
            ? `<div class="quiz-section-title" style="margin-top:0">Phần 1: Trắc nghiệm (${mcq.length} câu)</div>
               ${mcq
                 .map(
                   (item, i) => `
                 <div class="quiz-q-box" id="q-mcq-${i}" data-mcq="${i}">
                   <div class="quiz-q-head">
                     <span class="quiz-q-badge">Câu ${i + 1}</span>
                   </div>
                   <div class="quiz-q-text">${fmtMath(item.q)}</div>
                   <div class="quiz-options">
                     ${(item.options || [])
                       .map(
                         (opt, oi) => `
                       <button type="button" class="quiz-opt-btn" data-mcq-pick="${i}" data-opt="${oi}">
                         <span class="quiz-opt-letter">${letters[oi] || oi + 1}</span>
                         <span>${fmtMath(opt)}</span>
                       </button>`
                       )
                       .join("")}
                   </div>
                   <div class="quiz-explain hidden" data-mcq-exp="${i}">${fmtMath(item.explain || "")}</div>
                 </div>`
                 )
                 .join("")}`
            : ""
        }

        ${
          tf.length
            ? `<div class="quiz-section-title">Phần 2: Trắc nghiệm Đúng / Sai (${tf.length} câu)</div>
               ${tf
                 .map((item, i) => {
                   const qNum = mcq.length + i + 1;
                   const subItems = Array.isArray(item.items) && item.items.length
                     ? item.items
                     : [{ label: "a", text: item.q, answer: item.answer, explain: item.explain }];
                   const stemText = Array.isArray(item.items) && item.items.length ? item.q : "Xét tính đúng sai của nhận định sau:";
                   return `
                 <div class="quiz-q-box" id="q-tf-${i}" data-tf="${i}">
                   <div class="quiz-q-head">
                     <span class="quiz-q-badge">Câu ${qNum}</span>
                     <span style="font-size:12px;color:var(--muted);font-weight:600">Đúng / Sai (${subItems.length} ý)</span>
                   </div>
                   <div class="quiz-q-text">${fmtMath(stemText)}</div>
                   <table class="tf-table">
                     <tbody>
                       ${subItems
                         .map(
                           (sub, si) => `
                         <tr>
                           <td><strong>${esc(sub.label || subLetters[si] || si + 1)})</strong> ${fmtMath(sub.text)}
                             <div class="quiz-explain hidden" data-tf-exp="${i}-${si}" style="margin-top:6px">${fmtMath(sub.explain || "")}</div>
                           </td>
                           <td class="tf-choice-cell">
                             <button type="button" class="tf-mini-btn" data-tf-pick="${i}-${si}" data-val="true">Đúng</button>
                             <button type="button" class="tf-mini-btn" data-tf-pick="${i}-${si}" data-val="false">Sai</button>
                           </td>
                         </tr>`
                         )
                         .join("")}
                     </tbody>
                   </table>
                 </div>`;
                 })
                 .join("")}`
            : ""
        }

        ${
          essay.length
            ? `<div class="quiz-section-title">Phần 3: Tự luận (${essay.length} câu)</div>
               ${essay
                 .map(
                   (item, i) => `
                 <div class="quiz-q-box" id="q-essay-${i}">
                   <div class="quiz-q-head">
                     <span class="quiz-q-badge">Câu ${mcq.length + tf.length + i + 1}</span>
                     <span style="font-size:12px;color:var(--muted);font-weight:600">Tự luận</span>
                   </div>
                   <div class="quiz-q-text">${fmtEssay(item.q)}</div>
                   <textarea class="essay-lined" data-essay-input="${i}" rows="5" placeholder="Viết bài làm tự luận tại đây..."></textarea>
                   <div class="quiz-explain hidden" data-essay-ans="${i}">
                     <strong>Gợi ý đáp án:</strong> ${fmtEssay(item.sample_answer || "")}
                   </div>
                 </div>`
                 )
                 .join("")}`
            : ""
        }

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
          <button type="button" class="btn btn-primary" id="gradeQuizBtn">Nộp bài &amp; Chấm điểm</button>
        </div>
      </div>

      <aside class="exam-nav-panel">
        <div class="exam-nav-timer">
          <span>${limitMin > 0 ? "⏱ Còn lại" : "⏱ Thời gian"}</span>
          <strong id="examNavClock">${limitMin > 0 ? fmtClock(remainingSec) : "00:00"}</strong>
        </div>
        <h4>Bảng câu hỏi (${navItems.length})</h4>
        <div class="qnav-legend">
          <span><i class="qnav-dot" style="background:var(--primary)"></i>Đã làm</span>
          <span><i class="qnav-dot" style="background:var(--surface-2);border:1px solid var(--border)"></i>Chưa làm</span>
        </div>
        <div class="qnav-grid" id="examQNavGrid">
          ${navItems
            .map(
              n => `<button type="button" class="qnav-btn" data-qjump="${n.id}" data-qnav-key="${n.type}-${n.idx}">${n.num}</button>`
            )
            .join("")}
        </div>
      </aside>
    </div>
  `;

  const mcqAnswers = {};
  const tfAnswers = {};

  const markNavDone = (type, idx, isDone) => {
    const btn = ws.querySelector(`[data-qnav-key="${type}-${idx}"]`);
    if (btn) btn.classList.toggle("done", isDone);
  };

  $("#examQNavGrid").addEventListener("click", e => {
    const btn = e.target.closest("[data-qjump]");
    if (!btn) return;
    const target = document.getElementById(btn.dataset.qjump);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("flash");
      setTimeout(() => target.classList.remove("flash"), 900);
    }
  });

  const doGrade = async () => {
    if (graded) return;
    graded = true;
    stopWarmupGameTimer();

    let correct = 0;
    let totalAuto = mcq.length;
    const analysisItems = [];

    mcq.forEach((item, i) => {
      const picked = mcqAnswers[i];
      const ans = Number(item.answer);
      const isOk = picked === ans;
      if (isOk) correct++;
      analysisItems.push({
        q: item.q,
        isCorrect: isOk,
        pickedText: picked !== undefined ? `${letters[picked] || ""}. ${item.options?.[picked] || ""}` : "Chưa chọn",
        correctText: `${letters[ans] || ""}. ${item.options?.[ans] || ""}`,
        explain: item.explain || "",
      });
      ws.querySelectorAll(`[data-mcq-pick="${i}"]`).forEach(b => {
        const oi = Number(b.dataset.opt);
        b.classList.remove("selected");
        if (oi === ans) b.classList.add("correct");
        else if (oi === picked && !isOk) b.classList.add("wrong");
      });
      ws.querySelector(`[data-mcq-exp="${i}"]`)?.classList.remove("hidden");
      const navBtn = ws.querySelector(`[data-qnav-key="mcq-${i}"]`);
      if (navBtn) {
        navBtn.classList.remove("done");
        navBtn.classList.add(isOk ? "correct" : "wrong");
      }
    });

    tf.forEach((item, i) => {
      const subItems = Array.isArray(item.items) && item.items.length
        ? item.items
        : [{ label: "a", text: item.q, answer: item.answer, explain: item.explain }];
      let allSubOk = true;
      subItems.forEach((sub, si) => {
        totalAuto++;
        const key = `${i}-${si}`;
        const picked = tfAnswers[key];
        const ans = Boolean(sub.answer);
        const isOk = picked === ans;
        if (isOk) correct++;
        else allSubOk = false;
        analysisItems.push({
          q: `${sub.label || subLetters[si] || si + 1}) ${sub.text}`,
          isCorrect: isOk,
          pickedText: picked === undefined ? "Chưa chọn" : picked ? "Đúng" : "Sai",
          correctText: ans ? "Đúng" : "Sai",
          explain: sub.explain || "",
        });
        ws.querySelectorAll(`[data-tf-pick="${key}"]`).forEach(b => {
          const v = b.dataset.val === "true";
          b.classList.remove("selected");
          if (v === ans) b.classList.add("correct");
          else if (v === picked && !isOk) b.classList.add("wrong");
        });
        ws.querySelector(`[data-tf-exp="${key}"]`)?.classList.remove("hidden");
      });
      const navBtn = ws.querySelector(`[data-qnav-key="tf-${i}"]`);
      if (navBtn) {
        navBtn.classList.remove("done");
        navBtn.classList.add(allSubOk ? "correct" : "wrong");
      }
    });

    essay.forEach((_, i) => {
      ws.querySelector(`[data-essay-ans="${i}"]`)?.classList.remove("hidden");
    });

    const score10 = totalAuto > 0 ? ((correct / totalAuto) * 10).toFixed(1) : "—";
    const scoreText = totalAuto > 0 ? `${score10}/10 (${correct}/${totalAuto})` : "Tự luận";

    const banner = $("#quizScoreBanner");
    banner.classList.remove("hidden");
    banner.innerHTML = `<span>🎉 Hoàn thành! Điểm: <strong>${scoreText}</strong></span><span>Đã lưu vào Lịch sử bài làm môn ${esc(qz.subject || state.quizSubject)}.</span>`;

    const aBox = $("#quizAnalysisBox");
    aBox.classList.remove("hidden");
    aBox.innerHTML = `<h4 style="margin:0 0 10px">Phân tích lỗi sai &amp; câu đúng</h4>` + renderAnalysisItemsHtml(analysisItems);
    banner.scrollIntoView({ behavior: "smooth", block: "nearest" });
    launchFireworks();

    try {
      const saved = await api("/api/quiz-attempts", {
        method: "POST",
        body: JSON.stringify({
          quiz_id: qz.id,
          class_id: cls.id,
          subject: qz.subject || state.quizSubject,
          quiz_title: qz.title,
          mode: "exam",
          correct_count: correct,
          total_count: totalAuto,
          score_text: scoreText,
          duration_sec: elapsedSec,
          analysis_json: JSON.stringify(analysisItems),
        }),
      });
      state.quizAttempts.unshift({
        id: saved.id,
        quiz_id: qz.id,
        class_id: cls.id,
        subject: qz.subject || state.quizSubject,
        quiz_title: qz.title,
        mode: "exam",
        correct_count: correct,
        total_count: totalAuto,
        score_text: scoreText,
        duration_sec: elapsedSec,
        analysis_json: JSON.stringify(analysisItems),
        created_at: new Date().toISOString().slice(0, 16).replace("T", " "),
      });
    } catch {}
  };

  examTimerId = setInterval(() => {
    elapsedSec++;
    const clk = $("#examClock");
    const navClk = $("#examNavClock");
    if (limitMin > 0) {
      remainingSec--;
      const tStr = fmtClock(Math.max(0, remainingSec));
      if (clk) clk.textContent = tStr;
      if (navClk) navClk.textContent = tStr;
      if (remainingSec <= 0) {
        toast("Đã hết giờ làm bài! Hệ thống tự động nộp bài.", "warn");
        doGrade();
      }
    } else {
      const tStr = fmtClock(elapsedSec);
      if (clk) clk.textContent = tStr;
      if (navClk) navClk.textContent = tStr;
    }
  }, 1000);

  $("#backToQuizListBtn").onclick = () => {
    stopWarmupGameTimer();
    state.quizMode = "list";
    renderQuizWorkspace(cls);
  };
  $("#switchToGameBtn").onclick = () => {
    stopWarmupGameTimer();
    state.quizMode = "game";
    renderQuizWorkspace(cls);
  };

  ws.querySelectorAll("[data-mcq-pick]").forEach(btn => {
    btn.onclick = () => {
      if (graded) return;
      const qi = Number(btn.dataset.mcqPick);
      mcqAnswers[qi] = Number(btn.dataset.opt);
      ws.querySelectorAll(`[data-mcq-pick="${qi}"]`).forEach(b => b.classList.toggle("selected", b === btn));
      markNavDone("mcq", qi, true);
    };
  });

  ws.querySelectorAll("[data-tf-pick]").forEach(btn => {
    btn.onclick = () => {
      if (graded) return;
      const key = btn.dataset.tfPick;
      const [qiStr] = key.split("-");
      const qi = Number(qiStr);
      tfAnswers[key] = btn.dataset.val === "true";
      ws.querySelectorAll(`[data-tf-pick="${key}"]`).forEach(b => b.classList.toggle("selected", b === btn));
      markNavDone("tf", qi, true);
    };
  });

  ws.querySelectorAll("[data-essay-input]").forEach(ta => {
    ta.oninput = () => {
      markNavDone("essay", Number(ta.dataset.essayInput), ta.value.trim().length > 0);
    };
  });

  $("#gradeQuizBtn").onclick = doGrade;

  $("#downloadQuizHtmlBtn").onclick = () => {
    const htmlDoc = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(qz.title)}</title><style>body{font-family:"Segoe UI",Arial,sans-serif;max-width:820px;margin:24px auto;padding:0 16px;color:#0f172a;line-height:1.6}h1{color:#0f766e}h2{border-bottom:2px solid #e2e8f0;padding-bottom:6px;margin-top:24px}.q{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:12px}ul{margin:6px 0 0;padding-left:20px}</style></head><body><h1>${esc(qz.title)}</h1><p><strong>Lớp:</strong> ${esc(cls.name)} · <strong>Môn:</strong> ${esc(qz.subject || state.quizSubject)}</p>${mcq.length ? `<h2>Phần 1: Trắc nghiệm</h2>${mcq.map((m, i) => `<div class="q"><strong>Câu ${i + 1}:</strong> ${esc(m.q)}<ul>${(m.options || []).map((o, oi) => `<li>${letters[oi]}. ${esc(o)}</li>`).join("")}</ul></div>`).join("")}` : ""}${tf.length ? `<h2>Phần 2: Đúng / Sai</h2>${tf.map((t, i) => `<div class="q"><strong>Câu ${i + 1}:</strong> ${esc(t.q)}</div>`).join("")}` : ""}${essay.length ? `<h2>Phần 3: Tự luận</h2>${essay.map((e, i) => `<div class="q"><strong>Câu ${i + 1}:</strong> ${esc(e.q)}</div>`).join("")}` : ""}</body></html>`;
    const blob = new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `De-${qz.title.replace(/[^a-zA-Z0-9_-]+/g, "-")}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Đã tải file Đề HTML!");
  };
}

function renderWarmupGame(ws, cls, qz) {
  stopWarmupGameTimer();
  const tfGameQs = [];
  (qz.quiz?.tf || []).forEach(t => {
    if (Array.isArray(t.items) && t.items.length) {
      const subs = qz.mode === "quiz" ? [t.items[0]] : t.items;
      subs.forEach(sub => {
        tfGameQs.push({
          q: `[Đúng/Sai] ${t.q ? t.q + " — " : ""}${sub.text}`,
          options: ["Đúng", "Sai"],
          answer: sub.answer ? 0 : 1,
          explain: sub.explain || "",
        });
      });
    } else {
      tfGameQs.push({
        q: `[Đúng/Sai] ${t.q}`,
        options: ["Đúng", "Sai"],
        answer: t.answer ? 0 : 1,
        explain: t.explain || "",
      });
    }
  });
  const questions = [
    ...(qz.quiz?.mcq || []).map(m => ({
      q: m.q,
      options: m.options || [],
      answer: Number(m.answer),
      explain: m.explain || "",
    })),
    ...tfGameQs,
  ];

  if (!questions.length) {
    ws.innerHTML = `<div class="panel empty-state">Bộ đề này chưa có câu Trắc nghiệm hoặc Đúng/Sai để chơi Leo núi Quiz Cute. <button type="button" class="btn btn-sm btn-ghost" id="backFromEmptyGame">Quay lại</button></div>`;
    $("#backFromEmptyGame").onclick = () => {
      state.quizMode = "list";
      renderQuizWorkspace(cls);
    };
    return;
  }

  const GAME_MODES = {
    climb: { icon: "🏔️", name: "Leo Núi Tri Thức", desc: "Leo lên đỉnh núi cắm cờ chiến thắng" },
    soccer: { icon: "⚽", name: "Đá Bóng Sút Phạt", desc: "Trả lời đúng để sút tung lưới thủ môn" },
    space: { icon: "🚀", name: "Phóng Tên Lửa Vũ Trụ", desc: "Bay xuyên không gian chinh phục hành tinh" },
    fishing: { icon: "🎣", name: "Câu Cá Đại Dương", desc: "Thả câu săn cá vàng & kho báu tri thức" },
  };
  const MASCOTS = ["🦊", "🐰", "🐼", "🐱", "🐸"];
  let playerName = localStorage.getItem("nt_player") || cls.student || "Học sinh";
  let mascot = localStorage.getItem("nt_mascot") || "🦊";
  let gameType = localStorage.getItem("nt_gametype") || "climb";

  let idx = 0;
  let xp = 0;
  let streak = 0;
  let correctCount = 0;
  let totalLimitMin = Number(qz.time_limit_min) > 0 ? Number(qz.time_limit_min) : 10;
  let totalClockSec = 0;
  let locked = false;
  let startedAt = Date.now();
  const analysisItems = [];
  const fmtGameClock = sec => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

  const getLevelInfo = totalXp => {
    const level = Math.floor(totalXp / 300) + 1;
    const inLevel = totalXp % 300;
    return { level, pct: Math.round((inLevel / 300) * 100), nextXp: level * 300 };
  };

  const renderGameScene = (stepIdx, totalSteps, gainedXpText = "", outcome = "") => {
    const progress = totalSteps > 0 ? Math.min(1, stepIdx / totalSteps) : 0;

    if (gameType === "soccer") {
      // Ball shoots toward goal when outcome === "goal", or saved when outcome === "miss"
      const ballLeft = outcome === "goal" ? 79 : outcome === "miss" ? 66 : 22;
      const ballBottom = outcome === "goal" ? 44 : outcome === "miss" ? 36 : 24;
      const keeperLeft = outcome === "goal" ? 84 : 74;
      const keeperBottom = outcome === "goal" ? 26 : 38;
      return `
        <div class="climb-scene soccer">
          <svg class="climb-svg" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
            <circle cx="90" cy="36" r="18" fill="#FDE047" opacity="0.9"/>
            <ellipse cx="320" cy="30" rx="34" ry="11" fill="#fff" opacity="0.8"/>
            <rect x="610" y="54" width="130" height="82" fill="rgba(255,255,255,0.2)" stroke="#FFFFFF" stroke-width="5"/>
            <line x1="640" y1="54" x2="640" y2="136" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
            <line x1="675" y1="54" x2="675" y2="136" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
            <line x1="710" y1="54" x2="710" y2="136" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
            <line x1="610" y1="95" x2="740" y2="95" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
            <circle cx="176" cy="136" r="5" fill="#fff"/>
          </svg>
          <div class="climb-avatar" style="left:16%;bottom:18%">
            <span class="climb-avatar-emoji">${mascot}</span>
            <span class="climb-avatar-tag">${esc(playerName)} · ${stepIdx} bàn</span>
          </div>
          <div class="soccer-ball" style="left:${ballLeft}%;bottom:${ballBottom}%">⚽</div>
          <div class="soccer-keeper" style="left:${keeperLeft}%;bottom:${keeperBottom}%">🧤</div>
          ${gainedXpText ? `<div class="xp-float" style="left:65%;bottom:55%">${esc(gainedXpText)}</div>` : ""}
        </div>`;
    }

    if (gameType === "space") {
      const leftPct = 14 + progress * 68;
      const bottomPct = 22 + progress * 50;
      return `
        <div class="climb-scene space">
          <svg class="climb-svg" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
            <circle cx="120" cy="40" r="2" fill="#fff"/><circle cx="210" cy="80" r="2.5" fill="#FDE047"/>
            <circle cx="340" cy="30" r="2" fill="#fff"/><circle cx="460" cy="95" r="2" fill="#93C5FD"/>
            <circle cx="560" cy="45" r="2.5" fill="#fff"/><circle cx="710" cy="110" r="2" fill="#F9A8D4"/>
            <circle cx="80" cy="145" r="34" fill="#2563EB"/><path d="M62,135 Q85,120 100,145 Q80,165 62,135 Z" fill="#22C55E"/>
            <circle cx="670" cy="48" r="28" fill="#F59E0B"/>
            <ellipse cx="670" cy="48" rx="46" ry="10" fill="none" stroke="#FDE047" stroke-width="4"/>
            <path d="M105,135 Q390,95 650,50" fill="none" stroke="rgba(253,224,71,0.45)" stroke-width="4" stroke-dasharray="8 8"/>
          </svg>
          <div class="climb-avatar" style="left:${leftPct}%;bottom:${bottomPct}%">
            <span class="climb-avatar-emoji">🚀</span>
            <span class="climb-avatar-tag">${mascot} ${esc(playerName)}</span>
          </div>
          ${gainedXpText ? `<div class="xp-float" style="left:${leftPct}%;bottom:${bottomPct + 18}%">${esc(gainedXpText)}</div>` : ""}
        </div>`;
    }

    if (gameType === "fishing") {
      const boatLeft = 18 + progress * 56;
      const catches = ["🐠", "🐡", "🦀", "🐙", "💎"];
      const caughtIcon = outcome === "goal" ? catches[stepIdx % catches.length] : "";
      return `
        <div class="climb-scene fishing">
          <svg class="climb-svg" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
            <circle cx="720" cy="36" r="20" fill="#F59E0B" opacity="0.9"/>
            <path d="M0,66 Q60,56 120,66 T240,66 T360,66 T480,66 T600,66 T720,66 T800,66 L800,180 L0,180 Z" fill="rgba(14,165,233,0.35)"/>
          </svg>
          <div class="fish-item" style="left:28%;bottom:18%">🐠</div>
          <div class="fish-item" style="left:52%;bottom:12%;animation-delay:0.8s">🐙</div>
          <div class="fish-item" style="left:74%;bottom:20%;animation-delay:1.5s">💎</div>
          <div class="climb-avatar" style="left:${boatLeft}%;bottom:54%">
            <span class="climb-avatar-emoji">${mascot}⛵</span>
            <span class="climb-avatar-tag">${esc(playerName)} · ${stepIdx} cá</span>
          </div>
          ${caughtIcon ? `<div class="xp-float" style="left:${boatLeft}%;bottom:74%">${caughtIcon} ${esc(gainedXpText)}</div>` : gainedXpText ? `<div class="xp-float" style="left:${boatLeft}%;bottom:74%">${esc(gainedXpText)}</div>` : ""}
        </div>`;
    }

    // Default: climb
    const leftPct = 12 + progress * 66;
    const bottomPct = 16 + progress * 56;
    return `
      <div class="climb-scene" id="climbScene">
        <svg class="climb-svg" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
          <circle cx="95" cy="42" r="22" fill="#FDE047" opacity="0.9"/>
          <ellipse cx="220" cy="40" rx="34" ry="13" fill="#fff" opacity="0.85"/>
          <ellipse cx="242" cy="36" rx="22" ry="11" fill="#fff" opacity="0.85"/>
          <ellipse cx="520" cy="32" rx="38" ry="13" fill="#fff" opacity="0.8"/>
          <path d="M0,180 L190,75 L340,145 L510,55 L680,180 Z" fill="#86EFAC" opacity="0.75"/>
          <path d="M120,180 L380,68 L625,25 L800,180 Z" fill="#10B981"/>
          <path d="M565,55 L625,25 L682,66 L645,58 L625,70 L602,55 Z" fill="#FFFFFF"/>
          <path d="M85,155 Q310,120 625,40" fill="none" stroke="#FEF08A" stroke-width="5" stroke-dasharray="10 8" stroke-linecap="round"/>
          <line x1="625" y1="25" x2="625" y2="3" stroke="#1E293B" stroke-width="3"/>
          <polygon points="625,3 656,11 625,19" fill="#EC4899"/>
        </svg>
        <div class="climb-avatar" style="left:${leftPct}%;bottom:${bottomPct}%">
          <span class="climb-avatar-emoji">${mascot}</span>
          <span class="climb-avatar-tag">${esc(playerName)}</span>
        </div>
        ${gainedXpText ? `<div class="xp-float" style="left:${leftPct}%;bottom:${bottomPct + 18}%">${esc(gainedXpText)}</div>` : ""}
      </div>`;
  };

  function showStartScreen() {
    const gm = GAME_MODES[gameType] || GAME_MODES.climb;
    ws.innerHTML = `
      <div class="game-stage cute">
        <div id="startSceneWrap">${renderGameScene(0, questions.length)}</div>
        <div class="game-card" style="text-align:center">
          <span class="cute-badge">${gm.icon} ${gm.name} · ${esc(qz.subject || state.quizSubject)}</span>
          <h2 style="margin:10px 0 6px">${esc(qz.title)}</h2>
          <p style="color:var(--muted);font-size:13px;margin:0 0 14px">
            Chọn trò chơi bạn thích, trả lời đúng để tích lũy <strong>EXP</strong> và ghi tên vào <strong>Bảng Xếp Hạng</strong>!
          </p>

          <div style="max-width:520px;margin:0 auto 14px;text-align:left">
            <div style="font-size:12px;font-weight:700;color:var(--ink-2);margin-bottom:6px">Chọn trò chơi học tập</div>
            <div class="game-picker-grid" id="gameTypePicker">
              ${Object.entries(GAME_MODES)
                .map(
                  ([k, v]) => `
                  <button type="button" class="game-pick-card ${k === gameType ? "active" : ""}" data-gtype="${k}">
                    <strong>${v.icon} ${v.name}</strong>
                    <span>${v.desc}</span>
                  </button>`
                )
                .join("")}
            </div>

            <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:8px;margin-bottom:8px">
              <label style="font-size:12px;font-weight:700;color:var(--ink-2);display:block">
                Tên người chơi / Học sinh
                <input id="gamePlayerInput" value="${esc(playerName)}" placeholder="Nhập tên học sinh..." style="margin-top:4px">
              </label>
              <label style="font-size:12px;font-weight:700;color:var(--ink-2);display:block">
                Thời gian cả bài (phút, 0 = KGH)
                <input id="gameTimeLimitInput" type="number" min="0" max="180" value="${totalLimitMin}" style="margin-top:4px">
              </label>
            </div>
            <div style="font-size:12px;font-weight:700;color:var(--ink-2);margin-bottom:6px">Chọn nhân vật</div>
            <div style="display:flex;gap:8px;justify-content:center" id="mascotPicker">
              ${MASCOTS.map(
                m => `<button type="button" class="btn btn-sm ${m === mascot ? "btn-primary" : "btn-ghost"}" data-mascot="${m}" style="font-size:20px;padding:6px 12px">${m}</button>`
              ).join("")}
            </div>
          </div>

          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap">
            <button type="button" class="btn btn-primary" id="startClimbBtn">🚀 Bắt đầu chơi (${questions.length} câu)</button>
            <button type="button" class="btn btn-ghost" id="cancelStartBtn">← Quay lại</button>
          </div>
        </div>
      </div>`;

    $("#gameTypePicker").addEventListener("click", e => {
      const card = e.target.closest("[data-gtype]");
      if (!card) return;
      gameType = card.dataset.gtype;
      localStorage.setItem("nt_gametype", gameType);
      $("#gameTypePicker").querySelectorAll("[data-gtype]").forEach(b => b.classList.toggle("active", b === card));
      $("#startSceneWrap").innerHTML = renderGameScene(0, questions.length);
      const badge = ws.querySelector(".cute-badge");
      if (badge) badge.textContent = `${GAME_MODES[gameType].icon} ${GAME_MODES[gameType].name} · ${qz.subject || state.quizSubject}`;
    });

    $("#mascotPicker").addEventListener("click", e => {
      const btn = e.target.closest("[data-mascot]");
      if (!btn) return;
      mascot = btn.dataset.mascot;
      localStorage.setItem("nt_mascot", mascot);
      $("#mascotPicker").querySelectorAll("[data-mascot]").forEach(b => {
        b.className = `btn btn-sm ${b === btn ? "btn-primary" : "btn-ghost"}`;
      });
      $("#startSceneWrap").innerHTML = renderGameScene(0, questions.length);
    });

    $("#cancelStartBtn").onclick = () => {
      state.quizMode = "list";
      renderQuizWorkspace(cls);
    };

    $("#startClimbBtn").onclick = () => {
      playerName = $("#gamePlayerInput").value.trim() || cls.student || "Học sinh";
      localStorage.setItem("nt_player", playerName);
      totalLimitMin = Math.max(0, Math.min(180, Number($("#gameTimeLimitInput").value) || 0));
      totalClockSec = totalLimitMin > 0 ? totalLimitMin * 60 : 0;
      startedAt = Date.now();
      startTotalQuizClock();
      drawQuestion();
    };
  }

  function startTotalQuizClock() {
    stopWarmupGameTimer();
    gameTimerId = setInterval(() => {
      if (totalLimitMin > 0) {
        totalClockSec--;
        const tp = $("#gameTimerPill");
        if (tp) tp.textContent = `⏱ ${fmtGameClock(Math.max(0, totalClockSec))}`;
        if (totalClockSec <= 0) {
          stopWarmupGameTimer();
          toast("Đã hết thời gian làm bài Quiz!", "warn");
          finishGame();
        }
      } else {
        totalClockSec++;
        const tp = $("#gameTimerPill");
        if (tp) tp.textContent = `⏱ ${fmtGameClock(totalClockSec)}`;
      }
    }, 1000);
  }

  async function finishGame() {
    const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const score10 = ((correctCount / questions.length) * 10).toFixed(1);
    const scoreText = `${xp} EXP · ${score10}/10`;
    const lv = getLevelInfo(xp);
    launchFireworks();

    let savedId = null;
    try {
      const saved = await api("/api/quiz-attempts", {
        method: "POST",
        body: JSON.stringify({
          quiz_id: qz.id,
          class_id: cls.id,
          subject: qz.subject || state.quizSubject,
          player_name: playerName,
          quiz_title: qz.title,
          mode: "game",
          xp,
          correct_count: correctCount,
          total_count: questions.length,
          score_text: scoreText,
          duration_sec: durationSec,
          analysis_json: JSON.stringify(analysisItems),
        }),
      });
      savedId = saved.id;
      state.quizAttempts.unshift({
        id: saved.id,
        quiz_id: qz.id,
        class_id: cls.id,
        subject: qz.subject || state.quizSubject,
        player_name: playerName,
        quiz_title: qz.title,
        mode: "game",
        xp,
        correct_count: correctCount,
        total_count: questions.length,
        score_text: scoreText,
        duration_sec: durationSec,
        analysis_json: JSON.stringify(analysisItems),
        created_at: new Date().toISOString().slice(0, 16).replace("T", " "),
      });
    } catch {}

    let leaderboard = [];
    try {
      leaderboard = await api(`/api/quiz-leaderboard?quiz_id=${qz.id}`);
    } catch {}

    const medals = ["🥇", "🥈", "🥉"];

    ws.innerHTML = `
      <div class="game-stage cute" style="text-align:center">
        ${renderGameScene(correctCount, questions.length, `+${xp} EXP 🏆`, "goal")}
        <h2 style="margin:6px 0 6px">${mascot} Hoàn thành ${(GAME_MODES[gameType] || GAME_MODES.climb).name}!</h2>
        <p style="opacity:0.95;margin:0 0 14px">${esc(playerName)} · Lớp ${esc(cls.name)} · Môn ${esc(qz.subject || state.quizSubject)}</p>
        <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-bottom:18px">
          <span class="game-pill">✨ Tổng EXP: ${xp}</span>
          <span class="game-pill">⭐ Cấp độ: Lv.${lv.level}</span>
          <span class="game-pill">🎯 Điểm: ${score10}/10</span>
          <span class="game-pill">✅ Đúng: ${correctCount}/${questions.length}</span>
        </div>
        <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn btn-ghost" id="replayGameBtn" style="background:#fff;color:#7C3AED">Chơi lại</button>
          <button type="button" class="btn btn-ghost" id="exitGameBtn" style="background:rgba(255,255,255,0.22);color:#fff;border-color:rgba(255,255,255,0.45)">← Quay lại kho đề</button>
        </div>
      </div>

      <div class="leaderboard-box">
        <div class="panel-head" style="margin-bottom:8px">
          <h4 style="margin:0">🏆 Bảng Xếp Hạng — ${esc(qz.title)}</h4>
          <span style="font-size:12px;color:var(--muted)">Xếp theo EXP cao nhất</span>
        </div>
        ${
          leaderboard.length
            ? leaderboard
                .map(
                  (row, i) => `
                <div class="lb-row ${row.id === savedId ? "me" : ""}">
                  <div class="lb-rank">${medals[i] || `#${i + 1}`}</div>
                  <div>
                    <strong>${esc(row.player_name || "Học sinh")}</strong>
                    <div style="font-size:11px;color:var(--muted)">Đúng ${row.correct_count}/${row.total_count} · ${row.duration_sec}s</div>
                  </div>
                  <span class="lb-xp">${row.xp} EXP</span>
                </div>`
                )
                .join("")
            : `<div style="font-size:13px;color:var(--muted)">Chưa có lượt chơi nào được lưu.</div>`
        }
      </div>

      <div class="analysis-box">
        <h4 style="margin:0 0 10px">Phân tích lỗi sai &amp; câu đúng</h4>
        ${renderAnalysisItemsHtml(analysisItems)}
      </div>`;

    $("#replayGameBtn").onclick = () => renderWarmupGame(ws, cls, qz);
    $("#exitGameBtn").onclick = () => {
      state.quizMode = "list";
      renderQuizWorkspace(cls);
    };
  }

  function drawQuestion() {
    if (idx >= questions.length) {
      stopWarmupGameTimer();
      finishGame();
      return;
    }

    const cur = questions[idx];
    locked = false;
    const lv = getLevelInfo(xp);

    const isSoccer = gameType === "soccer";
    const isSpace = gameType === "space";
    const isFishing = gameType === "fishing";
    const cornerLabels = ["A", "B", "C", "D"];
    const planetIcons = ["🪐", "🌕", "🛸", "☄️"];
    const fishIcons = ["🐠", "🐙", "🦀", "💎"];

    ws.innerHTML = `
      <div class="game-stage cute">
        <div class="game-hud">
          <span class="game-pill">🌟 Câu ${idx + 1}/${questions.length}</span>
          <span class="game-pill">✨ ${xp} EXP (Lv.${lv.level})</span>
          <span class="game-pill">🔥 Chuỗi: x${streak}</span>
          <span class="game-pill" id="gameTimerPill">⏱ ${fmtGameClock(totalClockSec)}</span>
          <button type="button" class="btn btn-sm btn-ghost" id="quitGameBtn" style="background:rgba(255,255,255,0.2);color:#fff;border-color:transparent">Thoát</button>
        </div>
        <div class="xp-bar-wrap">
          <span>Lv.${lv.level}</span>
          <div class="xp-bar-track"><div class="xp-bar-fill" style="width:${lv.pct}%"></div></div>
          <span>${xp}/${lv.nextXp} EXP</span>
        </div>

        ${
          isSoccer
            ? `
          <div class="game-card" style="margin-bottom:12px;padding:14px 16px">
            <div style="margin-bottom:6px"><span class="cute-badge">⚽ Sút Luân Lưu · Chọn góc gôn để sút! · ${esc(qz.subject || state.quizSubject)}</span></div>
            <div class="game-q" style="margin-bottom:0">${fmtMath(cur.q)}</div>
          </div>
          <div class="penalty-stage" id="penaltyStage">
            <div class="penalty-goal">
              ${cur.options
                .map(
                  (o, oi) => `
                <button type="button" class="penalty-corner" data-gopt="${oi}">
                  <span style="color:var(--primary-dark);margin-right:4px">${cornerLabels[oi] || oi + 1}.</span><span>${fmtMath(o)}</span>
                </button>`
                )
                .join("")}
            </div>
            <div class="penalty-keeper" id="penaltyKeeper" aria-hidden="true">
              <svg viewBox="0 0 100 110" width="82" height="92">
                <circle cx="50" cy="18" r="11" fill="#FDBA74"/>
                <path d="M40,14 Q50,4 60,14 Q58,9 50,9 Q42,9 40,14 Z" fill="#7C2D12"/>
                <path d="M36,30 L64,30 L60,64 L40,64 Z" fill="#F59E0B" stroke="#D97706" stroke-width="2"/>
                <text x="50" y="52" text-anchor="middle" fill="#fff" font-size="14" font-weight="800">1</text>
                <path d="M36,32 L12,18" stroke="#F59E0B" stroke-width="8" stroke-linecap="round"/>
                <path d="M64,32 L88,18" stroke="#F59E0B" stroke-width="8" stroke-linecap="round"/>
                <circle cx="10" cy="16" r="7" fill="#1E293B" stroke="#FDE047" stroke-width="2"/>
                <circle cx="90" cy="16" r="7" fill="#1E293B" stroke="#FDE047" stroke-width="2"/>
                <path d="M40,64 L32,88" stroke="#1E293B" stroke-width="9" stroke-linecap="round"/>
                <path d="M60,64 L68,88" stroke="#1E293B" stroke-width="9" stroke-linecap="round"/>
                <path d="M32,88 L28,100" stroke="#F59E0B" stroke-width="7" stroke-linecap="round"/>
                <path d="M68,88 L72,100" stroke="#F59E0B" stroke-width="7" stroke-linecap="round"/>
                <ellipse cx="26" cy="103" rx="7" ry="4" fill="#111827"/>
                <ellipse cx="74" cy="103" rx="7" ry="4" fill="#111827"/>
              </svg>
            </div>
            <div class="penalty-ball" id="penaltyBall">⚽</div>
            <div class="penalty-spot">
              <svg class="penalty-striker" id="penaltyStriker" viewBox="0 0 80 95" aria-hidden="true">
                <circle cx="40" cy="15" r="10" fill="#FDBA74"/>
                <path d="M31,12 Q40,3 49,12 Z" fill="#0F172A"/>
                <path d="M28,27 L52,27 L49,56 L31,56 Z" fill="#0D9488"/>
                <path d="M28,30 L16,44" stroke="#0D9488" stroke-width="7" stroke-linecap="round"/>
                <path d="M52,30 L64,44" stroke="#0D9488" stroke-width="7" stroke-linecap="round"/>
                <path d="M34,56 L28,82" stroke="#1E293B" stroke-width="8" stroke-linecap="round"/>
                <path d="M46,56 L54,82" stroke="#1E293B" stroke-width="8" stroke-linecap="round"/>
                <ellipse cx="27" cy="86" rx="6" ry="3.5" fill="#111827"/>
                <ellipse cx="55" cy="86" rx="6" ry="3.5" fill="#111827"/>
              </svg>
              <div class="penalty-player-tag">${mascot} ${esc(playerName)} · ${correctCount} bàn thắng</div>
            </div>
          </div>
          <div id="gameFeedback" class="quiz-explain hidden" style="margin-top:8px"></div>`
            : isSpace
              ? `
          <div class="game-card" style="margin-bottom:12px;padding:14px 16px">
            <div style="margin-bottom:6px"><span class="cute-badge">🚀 Phóng Tên Lửa Vũ Trụ · Chọn hành tinh đáp án để bay tới! · ${esc(qz.subject || state.quizSubject)}</span></div>
            <div class="game-q" style="margin-bottom:0">${fmtMath(cur.q)}</div>
          </div>
          <div class="space-stage" id="spaceStage">
            <div class="space-targets">
              ${cur.options
                .map(
                  (o, oi) => `
                <button type="button" class="space-planet-btn" data-gopt="${oi}">
                  <span class="space-planet-icon">${planetIcons[oi] || "🌟"}</span>
                  <span><strong>${cornerLabels[oi] || oi + 1}.</strong> ${fmtMath(o)}</span>
                </button>`
                )
                .join("")}
            </div>
            <div class="space-rocket" id="spaceRocket" aria-hidden="true">
              <svg viewBox="0 0 80 96" width="64" height="76">
                <path d="M40,6 C54,22 58,44 56,64 L24,64 C22,44 26,22 40,6 Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="2"/>
                <path d="M40,6 C48,15 52,22 54,28 L26,28 C28,22 32,15 40,6 Z" fill="#EF4444"/>
                <circle cx="40" cy="42" r="9" fill="#38BDF8" stroke="#0284C7" stroke-width="2.5"/>
                <path d="M24,48 L10,66 L24,64 Z" fill="#EF4444"/>
                <path d="M56,48 L70,66 L56,64 Z" fill="#EF4444"/>
                <rect x="31" y="64" width="18" height="6" rx="2" fill="#475569"/>
                <path d="M33,70 L40,92 L47,70 Z" fill="#F97316"/>
                <path d="M36,70 L40,85 L44,70 Z" fill="#FDE047"/>
              </svg>
            </div>
            <div class="space-launchpad">
              <span class="penalty-player-tag">${mascot} Phi hành gia ${esc(playerName)} · ${correctCount} hành tinh</span>
            </div>
          </div>
          <div id="gameFeedback" class="quiz-explain hidden" style="margin-top:8px"></div>`
              : isFishing
                ? `
          <div class="game-card" style="margin-bottom:12px;padding:14px 16px">
            <div style="margin-bottom:6px"><span class="cute-badge">🎣 Câu Cá Đại Dương · Chọn chú cá mang đáp án đúng để thả câu! · ${esc(qz.subject || state.quizSubject)}</span></div>
            <div class="game-q" style="margin-bottom:0">${fmtMath(cur.q)}</div>
          </div>
          <div class="fishing-stage" id="fishingStage">
            <div class="fishing-boat-zone">
              <svg viewBox="0 0 130 76" width="130" height="76" aria-hidden="true">
                <circle cx="52" cy="18" r="9" fill="#FDBA74"/>
                <path d="M40,14 L64,14 L58,6 L46,6 Z" fill="#F59E0B"/>
                <path d="M42,27 L62,27 L60,46 L44,46 Z" fill="#0D9488"/>
                <line x1="60" y1="34" x2="108" y2="10" stroke="#78350F" stroke-width="3" stroke-linecap="round"/>
                <path d="M18,46 L94,46 L82,66 L30,66 Z" fill="#B45309" stroke="#78350F" stroke-width="2"/>
              </svg>
              <span class="penalty-player-tag" style="position:absolute;top:4px;left:10px">${mascot} ${esc(playerName)} · ${correctCount} cá</span>
            </div>
            <div class="fishing-line-hook" id="fishingLineHook"></div>
            <div class="fishing-ocean">
              ${cur.options
                .map(
                  (o, oi) => `
                <button type="button" class="fish-target-btn" data-gopt="${oi}">
                  <span class="fish-target-icon">${fishIcons[oi] || "🐟"}</span>
                  <span><strong>${cornerLabels[oi] || oi + 1}.</strong> ${fmtMath(o)}</span>
                </button>`
                )
                .join("")}
            </div>
          </div>
          <div id="gameFeedback" class="quiz-explain hidden" style="margin-top:8px"></div>`
                : `
          <div id="mountainSceneWrap">${renderGameScene(correctCount, questions.length)}</div>
          <div class="game-card">
            <div style="margin-bottom:8px"><span class="cute-badge">${(GAME_MODES[gameType] || GAME_MODES.climb).icon} ${(GAME_MODES[gameType] || GAME_MODES.climb).name} · ${esc(qz.subject || state.quizSubject)}</span></div>
            <div class="game-q">${fmtMath(cur.q)}</div>
            <div class="game-opts">
              ${cur.options.map((o, oi) => `<button type="button" class="game-opt" data-gopt="${oi}">${fmtMath(o)}</button>`).join("")}
            </div>
            <div id="gameFeedback" class="quiz-explain hidden" style="margin-top:12px"></div>
          </div>`
        }
      </div>
    `;

    $("#quitGameBtn").onclick = () => {
      stopWarmupGameTimer();
      state.quizMode = "list";
      renderQuizWorkspace(cls);
    };

    const handlePick = pickedIdx => {
      if (locked) return;
      locked = true;

      const isRight = pickedIdx === cur.answer;
      let gained = 0;
      if (isRight) {
        streak++;
        correctCount++;
        gained = 100 + streak * 25;
        xp += gained;
      } else {
        streak = 0;
      }

      if (isSoccer) {
        const cornerPos = [
          { left: "22%", top: "20%" },
          { left: "78%", top: "20%" },
          { left: "22%", top: "52%" },
          { left: "78%", top: "52%" },
        ];
        const ballEl = $("#penaltyBall");
        const keeperEl = $("#penaltyKeeper");
        const strikerEl = $("#penaltyStriker");
        if (strikerEl) strikerEl.classList.add("kicking");
        if (pickedIdx >= 0 && cornerPos[pickedIdx]) {
          const target = cornerPos[pickedIdx];
          if (ballEl) {
            ballEl.style.left = target.left;
            ballEl.style.top = target.top;
            ballEl.style.transform = "translate(-50%, -50%) scale(0.85) rotate(360deg)";
          }
          let keeperIdx = pickedIdx;
          if (isRight) {
            const wrongIndices = cur.options.map((_, i) => i).filter(i => i !== cur.answer && cornerPos[i]);
            keeperIdx = wrongIndices.length
              ? wrongIndices[Math.floor(Math.random() * wrongIndices.length)]
              : (pickedIdx + 1) % 2;
          }
          const kPos = cornerPos[keeperIdx] || cornerPos[0];
          if (keeperEl) {
            keeperEl.classList.remove("diving-left", "diving-right");
            keeperEl.classList.add(keeperIdx % 2 === 0 ? "diving-left" : "diving-right");
            keeperEl.style.left = kPos.left;
            keeperEl.style.top = kPos.top;
          }
        }
      } else if (isSpace) {
        const planetPos = [
          { left: "26%", top: "24%", deg: "-32deg" },
          { left: "74%", top: "24%", deg: "32deg" },
          { left: "26%", top: "54%", deg: "-50deg" },
          { left: "74%", top: "54%", deg: "50deg" },
        ];
        const rocketEl = $("#spaceRocket");
        if (rocketEl && pickedIdx >= 0 && planetPos[pickedIdx]) {
          const p = planetPos[pickedIdx];
          rocketEl.style.left = p.left;
          rocketEl.style.top = p.top;
          rocketEl.style.transform = `translate(-50%, -50%) rotate(${p.deg}) scale(${isRight ? 1.08 : 0.9})`;
        }
      } else if (isFishing) {
        const linePos = [
          { left: "28%", height: "86px", deg: "18deg" },
          { left: "72%", height: "86px", deg: "-18deg" },
          { left: "28%", height: "152px", deg: "10deg" },
          { left: "72%", height: "152px", deg: "-10deg" },
        ];
        const hookEl = $("#fishingLineHook");
        if (hookEl && pickedIdx >= 0 && linePos[pickedIdx]) {
          const lp = linePos[pickedIdx];
          hookEl.style.left = lp.left;
          hookEl.style.height = lp.height;
          hookEl.style.transform = `rotate(${lp.deg})`;
        }
      } else {
        const sceneWrap = $("#mountainSceneWrap");
        if (sceneWrap) {
          sceneWrap.innerHTML = renderGameScene(
            correctCount,
            questions.length,
            isRight ? `+${gained} EXP!` : "Chưa trúng ~0 EXP",
            isRight ? "goal" : "miss"
          );
        }
      }

      analysisItems.push({
        q: cur.q,
        isCorrect: isRight,
        pickedText: pickedIdx >= 0 ? (cur.options[pickedIdx] || "") : "Hết giờ",
        correctText: cur.options[cur.answer] || "",
        explain: cur.explain || "",
      });

      ws.querySelectorAll("[data-gopt]").forEach(b => {
        const oi = Number(b.dataset.gopt);
        if (oi === cur.answer) b.classList.add("correct");
        else if (oi === pickedIdx && !isRight) b.classList.add("wrong");
      });

      const fb = $("#gameFeedback");
      fb.classList.remove("hidden");
      const rightMsg = isSoccer
        ? `⚽ VÀOOO! Thủ môn bay sai hướng · +${gained} EXP!`
        : isSpace
          ? `🚀 Đáp cánh hành tinh thành công! +${gained} EXP!`
          : isFishing
            ? `🎣 Câu trúng kho báu tri thức! +${gained} EXP!`
            : `🎉 Chính xác! +${gained} EXP!`;
      const wrongMsg = isSoccer
        ? `🧤 Thủ môn bay đúng góc cản phá mất rồi!`
        : isSpace
          ? `☄️ Ôi, tên lửa chạm nhầm thiên thạch rồi!`
          : isFishing
            ? `🦈 Cá tinh nghịch bơi mất tiêu rồi!`
            : `😅 Chưa đúng rồi! Cố lên nhé!`;
      const nextBtnText = idx + 1 < questions.length
        ? (isSoccer ? "Sút quả tiếp theo →" : isSpace ? "Phóng chặng tiếp →" : isFishing ? "Thả câu tiếp →" : "Chặng tiếp theo →")
        : "Xem kết quả & Bảng Xếp Hạng 🏆";
      fb.innerHTML = `<strong>${isRight ? rightMsg : pickedIdx === -1 ? "⏰ Hết giờ rồi!" : wrongMsg}</strong> ${fmtMath(cur.explain)} <div style="margin-top:8px"><button type="button" class="btn btn-sm btn-primary" id="nextGameQBtn">${nextBtnText}</button></div>`;
      $("#nextGameQBtn").onclick = () => {
        idx++;
        drawQuestion();
      };
    };

    ws.querySelectorAll("[data-gopt]").forEach(b => {
      b.onclick = () => handlePick(Number(b.dataset.gopt));
    });
  }

  showStartScreen();
}

loadAll();
