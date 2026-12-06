"use strict";

const KEY = "attendpro_data_v1";
const AUTH_KEY = "attendpro_auth_v1";
const BACKUP_NAME = "AttendPro-Backup.json";
const BACKUP_FOLDER = "AttendPro-Backups";
const FIREBASE_DB_URL = "https://attend-pro-c2af1-default-rtdb.firebaseio.com";
const FIREBASE_DATA_PATH = "/attendpro_data_v1.json";

const DEFAULT_USERNAME = "NITHYA";
const DEFAULT_PASSWORD = "0756442716";

const defaults = {
  settings: {
    basic: 45000,
    divisor: 200,
    weekday: 1.5,
    sunday: 2.5,
    poya: 2,
    allowance: 7200,
    attendance: 700,
    extraDay: 1000,
    leaveDays: 18,
    monthlyShortLeaveCount: 2,
    normalStart: "16:30",
    saturdayStart: "13:30",
    dinnerStart: "20:00",
    dinnerEnd: "20:30",
    lunchBreak: 1,
    epfRate: 8,
    allowanceLimit: 24,
    allowanceBelow: 700,
    allowanceAbove: 1000,
    username: DEFAULT_USERNAME,
    password: "",
    qrSecretCode: "1111"
  },
  records: {},
  leaves: [],
  holidays: [],
  deductions: [],
  backupDate: ""
};

let data;
let currentTab = "punch";
let month = localDate().slice(0, 7);
let backupDirectory = null;
let backupTimer = null;
let backupReady = false;
let cloudSyncTimer = null;
let isSyncingCloud = false;

let timePickerState = {
  open: false,
  date: "",
  key: "",
  hour12: 7,
  minute: 0,
  period: "AM"
};

const pages = {
  punch: "Scan QR to mark your attendance",
  dashboard: "Welcome to your workspace",
  attendance: "Manage your daily working hours",
  salary: "Monthly salary and overtime summary",
  deductions: "Manage monthly and recurring salary deductions",
  leaves: "Manage your annual leaves",
  holidays: "Manage company holidays",
  settings: "Customize your payroll settings",
  reports: "Attendance and payroll reports"
};

function getContentEl() {
  return document.getElementById("content");
}

function localDate() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")
  ].join("-");
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeDataStructure(raw) {
  const base = clone(defaults);
  const incoming = raw && typeof raw === "object" ? raw : {};

  return {
    ...base,
    ...incoming,
    settings: {
      ...base.settings,
      ...(incoming.settings && typeof incoming.settings === "object" ? incoming.settings : {})
    },
    records: incoming.records && typeof incoming.records === "object" ? incoming.records : {},
    leaves: Array.isArray(incoming.leaves) ? incoming.leaves : [],
    holidays: Array.isArray(incoming.holidays) ? incoming.holidays : [],
    deductions: Array.isArray(incoming.deductions) ? incoming.deductions : [],
    backupDate: typeof incoming.backupDate === "string" ? incoming.backupDate : ""
  };
}

function hasAnyUserData(obj) {
  if (!obj || typeof obj !== "object") return false;
  const hasRecords = obj.records && Object.keys(obj.records).length > 0;
  const hasLeaves = Array.isArray(obj.leaves) && obj.leaves.length > 0;
  const hasHolidays = Array.isArray(obj.holidays) && obj.holidays.length > 0;
  const hasDeductions = Array.isArray(obj.deductions) && obj.deductions.length > 0;
  return Boolean(hasRecords || hasLeaves || hasHolidays || hasDeductions);
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    data = normalizeDataStructure(saved);
  } catch {
    data = normalizeDataStructure(defaults);
  }
}

loadData();

async function pushToFirebase(showToast = false) {
  if (!FIREBASE_DB_URL || isSyncingCloud) return;
  isSyncingCloud = true;

  try {
    const payload = {
      ...data,
      updatedAt: Date.now()
    };

    const response = await fetch(`${FIREBASE_DB_URL}${FIREBASE_DATA_PATH}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Firebase HTTP ${response.status}`);
    }

    if (showToast) {
      toast("Synced to Firebase");
    }
  } catch (err) {
    console.warn("Firebase push failed:", err);
    if (showToast) {
      toast("Firebase sync failed. Check rules/network.");
    }
  } finally {
    isSyncingCloud = false;
  }
}

function scheduleFirebaseSync() {
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    pushToFirebase(false);
  }, 600);
}

async function pullFromFirebase() {
  if (!FIREBASE_DB_URL) return false;

  try {
    const response = await fetch(`${FIREBASE_DB_URL}${FIREBASE_DATA_PATH}`, {
      method: "GET",
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error(`Firebase HTTP ${response.status}`);
    }

    const remoteRaw = await response.json();

    if (remoteRaw && typeof remoteRaw === "object") {
      const remoteNormalized = normalizeDataStructure(remoteRaw);

      if (hasAnyUserData(remoteNormalized) || !hasAnyUserData(data)) {
        const currentPassword = data.settings.password;
        const currentUsername = data.settings.username;

        data = remoteNormalized;

        if (!data.settings.password && currentPassword) {
          data.settings.password = currentPassword;
        }
        if (!data.settings.username && currentUsername) {
          data.settings.username = currentUsername;
        }

        localStorage.setItem(KEY, JSON.stringify(data));
        syncPeriodControls();
        return true;
      }
    } else if (hasAnyUserData(data)) {
      await pushToFirebase(false);
    }
  } catch (err) {
    console.warn("Firebase pull failed:", err);
  }

  return false;
}

function syncPeriodControls() {
  const yearSelect = document.getElementById("globalYearSelect");
  const monthSelect = document.getElementById("globalMonthSelect");
  const badge = document.getElementById("activePeriodBadge");
  if (!yearSelect || !monthSelect) return;

  const [currentYearStr, currentMonthStr] = month.split("-");
  const currentYear = Number(currentYearStr) || new Date().getFullYear();
  const nowYear = new Date().getFullYear();

  const years = new Set([currentYear]);

  for (let y = nowYear - 10; y <= nowYear + 10; y++) {
    years.add(y);
  }

  Object.keys(data.records || {}).forEach(d => {
    const y = Number(d.slice(0, 4));
    if (y) years.add(y);
  });

  (data.leaves || []).forEach(l => {
    const y = Number(l.date?.slice(0, 4));
    if (y) years.add(y);
  });

  (data.holidays || []).forEach(h => {
    const y = Number(h.date?.slice(0, 4));
    if (y) years.add(y);
  });

  const sortedYears = Array.from(years).sort((a, b) => a - b);
  yearSelect.innerHTML = sortedYears
    .map(y => `<option value="${y}">${y}</option>`)
    .join("");

  yearSelect.value = String(currentYear);
  monthSelect.value = currentMonthStr;

  if (badge) {
    const monthLabel = monthSelect.options[monthSelect.selectedIndex]?.text || currentMonthStr;
    badge.textContent = `${monthLabel} ${currentYear}`;
  }
}

function onGlobalPeriodChange() {
  const yearSelect = document.getElementById("globalYearSelect");
  const monthSelect = document.getElementById("globalMonthSelect");
  if (!yearSelect || !monthSelect) return;

  const nextMonth = `${yearSelect.value}-${monthSelect.value}`;
  if (!/^\d{4}-\d{2}$/.test(nextMonth)) return;

  month = nextMonth;
  syncPeriodControls();
  render(currentTab);
}

document.getElementById("globalYearSelect")?.addEventListener("change", onGlobalPeriodChange);
document.getElementById("globalMonthSelect")?.addEventListener("change", onGlobalPeriodChange);

function save(showMessage = false) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));

    if (showMessage) toast("Changes saved successfully");

    scheduleBackup();
    scheduleFirebaseSync();
  } catch (error) {
    console.error(error);
    toast("Storage error. Please download a backup.");
  }
}

function money(n) {
  return "Rs. " + Number(n || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function toast(message) {
  const element = document.getElementById("toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("show");

  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    element.classList.remove("show");
  }, 2800);
}

function days() {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m, 0).getDate();
}

function rec(date) {
  if (!data.records[date]) {
    data.records[date] = { in: "", out: "" };
  }
  return data.records[date];
}

function timeMinutes(value) {
  if (!value) return 0;
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function format12Hour(hhmm) {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return "";
  const [hStr, mStr] = hhmm.split(":");
  const h24 = Number(hStr);
  const min = Number(mStr);
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(min).padStart(2, "0")} ${period}`;
}

function to24Hour(hour12, minute, period) {
  const h = Number(hour12);
  const m = Number(minute);
  let h24 = h % 12;
  if (period === "PM") h24 += 12;
  return `${String(h24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function openTimePicker(date, key) {
  if (!["in", "out"].includes(key)) return;
  const currentVal = rec(date)[key] || "";

  let hour12 = 7;
  let minute = 0;
  let period = "AM";

  if (/^\d{2}:\d{2}$/.test(currentVal)) {
    const [hStr, mStr] = currentVal.split(":");
    const h24 = Number(hStr);
    minute = Number(mStr);
    period = h24 >= 12 ? "PM" : "AM";
    hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  } else if (key === "out") {
    hour12 = 4;
    minute = 30;
    period = "PM";
  }

  timePickerState = {
    open: true,
    date,
    key,
    hour12,
    minute,
    period
  };

  renderTimePickerModal();
}

function closeTimePicker() {
  timePickerState.open = false;
  document.getElementById("customTimePickerModal")?.remove();
}

function setPickerField(field, val) {
  if (field === "hour12") timePickerState.hour12 = Number(val);
  if (field === "minute") timePickerState.minute = Number(val);
  if (field === "period") timePickerState.period = String(val);
}

function applyPickedTime() {
  const { date, key, hour12, minute, period } = timePickerState;
  if (!date || !["in", "out"].includes(key)) return;

  rec(date)[key] = to24Hour(hour12, minute, period);
  save(false);
  closeTimePicker();
  toast(`${key.toUpperCase()} set to ${format12Hour(rec(date)[key])} (${date})`);
  render("attendance");
}

function clearPickedTime() {
  const { date, key } = timePickerState;
  if (!date || !["in", "out"].includes(key)) return;

  rec(date)[key] = "";
  save(false);
  closeTimePicker();
  toast(`${key.toUpperCase()} cleared (${date})`);
  render("attendance");
}

function renderTimePickerModal() {
  document.getElementById("customTimePickerModal")?.remove();
  if (!timePickerState.open) return;

  const { date, key, hour12, minute, period } = timePickerState;

  const hourOptions = Array.from({ length: 12 }, (_, idx) => {
    const h = idx + 1;
    return `<option value="${h}" ${h === hour12 ? "selected" : ""}>${h}</option>`;
  }).join("");

  const minuteOptions = Array.from({ length: 60 }, (_, m) => {
    return `<option value="${m}" ${m === minute ? "selected" : ""}>${String(m).padStart(2, "0")}</option>`;
  }).join("");

  const modal = document.createElement("div");
  modal.id = "customTimePickerModal";
  modal.className = "time-picker-backdrop";
  modal.innerHTML = `
    <div class="time-picker-card" onclick="event.stopPropagation()">
      <div class="time-picker-header">
        <div>
          <h4>${key.toUpperCase()} Time</h4>
          <small>${escapeHTML(date)}</small>
        </div>
        <button type="button" class="time-picker-close" onclick="closeTimePicker()">✕</button>
      </div>

      <div class="time-picker-selectors">
        <label>
          <span>HOUR</span>
          <select onchange="setPickerField('hour12', this.value)">${hourOptions}</select>
        </label>
        <label>
          <span>MIN</span>
          <select onchange="setPickerField('minute', this.value)">${minuteOptions}</select>
        </label>
        <label>
          <span>AM/PM</span>
          <select onchange="setPickerField('period', this.value)">
            <option value="AM" ${period === "AM" ? "selected" : ""}>AM</option>
            <option value="PM" ${period === "PM" ? "selected" : ""}>PM</option>
          </select>
        </label>
      </div>

      <div class="time-picker-actions">
        <button type="button" class="time-picker-clear" onclick="clearPickedTime()">Clear</button>
        <button type="button" class="action time-picker-done" onclick="applyPickedTime()">Done</button>
      </div>
    </div>
  `;

  modal.addEventListener("click", closeTimePicker);
  document.body.appendChild(modal);
}

function isHoliday(date) {
  return data.holidays.some(h => h.date === date);
}

function dayType(date) {
  const weekday = new Date(date + "T12:00:00").getDay();

  if (isHoliday(date)) return "holiday";
  if (weekday === 0) return "sunday";
  if (weekday === 6) return "saturday";

  return "weekday";
}

function holidayType(date) {
  const holiday = data.holidays.find(h => h.date === date);
  return holiday ? holiday.type || "company" : "";
}

function isSpecialOtDay(date) {
  const type = dayType(date);
  return type === "sunday" || type === "holiday";
}

function getAttendanceStatus(date) {
  const r = rec(date);
  const type = dayType(date);

  if (isSpecialOtDay(date)) {
    return "";
  }

  const input = timeMinutes(r.in);
  const output = timeMinutes(r.out);

  if (r.out) {
    if (type === "saturday") {
      if (output > 0 && output < 810) {
        return "half";
      }
    } else {
      if (output > 0 && output < 900) {
        return "half";
      }
    }
  }

  if (r.in) {
    if (type === "saturday") {
      if (input >= 450) {
        return "half";
      }
    } else {
      if (input > 450 && input <= 455) {
        return "late";
      }

      if (input > 455 && input <= 540) {
        return "short";
      }

      if (input > 540 && input <= 960) {
        return "half";
      }
    }
  }

  if (r.out && type !== "saturday") {
    if (output >= 900 && output < 990) {
      return "short";
    }
  }

  return "";
}

function countsAsPresentDay(date) {
  const r = rec(date);
  if (!r.in || !r.out) return false;
  if (getAttendanceStatus(date) === "half") return false;

  if (isSpecialOtDay(date)) {
    const start = timeMinutes(r.in);
    let end = timeMinutes(r.out);
    if (end <= start) end += 1440;

    const specialStart = 450;
    const expectedEnd = timeMinutes(data.settings.normalStart) || 990;

    if (start > specialStart || end < expectedEnd) {
      return false;
    }
  }

  return true;
}

function getMonthlyShortLeaveDates(selectedMonth) {
  const result = [];

  const [year, m] = selectedMonth.split("-").map(Number);
  const totalDays = new Date(year, m, 0).getDate();

  for (let d = 1; d <= totalDays; d++) {
    const date = selectedMonth + "-" +
      String(d).padStart(2, "0");

    if (dayType(date) === "saturday" || isSpecialOtDay(date)) continue;

    if (data.leaves.some(l => l.date === date)) continue;

    if (getAttendanceStatus(date) === "short") {
      result.push(date);
    }
  }

  return result.sort();
}

function getMonthlyLateCount(selectedMonth) {
  const [year, m] = selectedMonth.split("-").map(Number);
  const totalDays = new Date(year, m, 0).getDate();

  let count = 0;

  for (let d = 1; d <= totalDays; d++) {
    const date = selectedMonth + "-" +
      String(d).padStart(2, "0");

    if (getAttendanceStatus(date) === "late") {
      count++;
    }
  }

  return count;
}

function getFreeShortLeaveCount() {
  return Math.max(
    0,
    Number(data.settings.monthlyShortLeaveCount) || 0
  );
}

function getLeaveWeight(date) {
  const type = dayType(date);

  if (type === "sunday" || type === "holiday") {
    return 0;
  }

  if (type === "saturday") {
    return 0.5;
  }

  return 1;
}

function getMonthLeaveUsage(selectedMonth) {
  const shortDates = getMonthlyShortLeaveDates(selectedMonth);
  const freeCount = getFreeShortLeaveCount();

  const excessShortDates = shortDates.slice(freeCount);

  const manualLeaveDays = data.leaves
    .filter(l => l.date.startsWith(selectedMonth))
    .reduce((total, l) => total + getLeaveWeight(l.date), 0);

  const halfDayDates = [];

  const [year, m] = selectedMonth.split("-").map(Number);
  const totalDays = new Date(year, m, 0).getDate();

  for (let d = 1; d <= totalDays; d++) {
    const date = selectedMonth + "-" +
      String(d).padStart(2, "0");

    if (data.leaves.some(l => l.date === date)) continue;

    if (getAttendanceStatus(date) === "half") {
      halfDayDates.push(date);
    }
  }

  return {
    manualLeaveDays,
    halfDayDates,
    shortDates,
    excessShortDates,
    usedLeaveDays:
      manualLeaveDays +
      halfDayDates.length * 0.5 +
      excessShortDates.length * 0.5
  };
}

function getAnnualLeaveUsage(year) {
  let total = 0;

  for (let m = 1; m <= 12; m++) {
    const selectedMonth =
      year + "-" + String(m).padStart(2, "0");

    total += getMonthLeaveUsage(selectedMonth).usedLeaveDays;
  }

  return total;
}

function getLeaveStatusText(date) {
  if (data.leaves.some(l => l.date === date)) {
    return "Annual Leave";
  }

  if (isHoliday(date)) {
    const type = holidayType(date);

    if (type === "poya") return "Poya Holiday";
    if (type === "mercantile") return "Mercantile Holiday";

    return "Company Holiday";
  }

  const status = getAttendanceStatus(date);

  if (status === "short") return "Short Leave";
  if (status === "half") return "Half Day";
  if (status === "late") return "Late";

  return "";
}

function calculate(date) {
  const r = rec(date);

  if (!r.in || !r.out) {
    return {
      hours: 0,
      ot: 0,
      pay: 0,
      breakHours: 0,
      netHours: 0
    };
  }

  const start = timeMinutes(r.in);
  let end = timeMinutes(r.out);

  if (end <= start) end += 1440;

  const totalMinutes = end - start;
  const hours = totalMinutes / 60;
  const type = dayType(date);
  const s = data.settings;

  let otMinutes = 0;
  let rate = 0;
  let overtimeStart = start;
  let breakHours = 0;

  if (type === "weekday") {
    overtimeStart = timeMinutes(s.normalStart);
    otMinutes = Math.max(0, end - Math.max(start, overtimeStart));
    rate = Number(s.weekday);

  } else if (type === "saturday") {
    overtimeStart = timeMinutes(s.saturdayStart);
    otMinutes = Math.max(0, end - Math.max(start, overtimeStart));
    rate = Number(s.weekday);

  } else if (isSpecialOtDay(date)) {
    overtimeStart = 450;
    otMinutes = Math.max(0, end - Math.max(start, overtimeStart));

    rate = type === "holiday" && holidayType(date) === "poya"
      ? Number(s.poya)
      : Number(s.sunday);
  }

  let dinnerStart = timeMinutes(s.dinnerStart);
  let dinnerEnd = timeMinutes(s.dinnerEnd);

  if (end > 1440) {
    if (dinnerStart < start) dinnerStart += 1440;
    if (dinnerEnd < start) dinnerEnd += 1440;
  }

  if (dinnerEnd < dinnerStart) dinnerEnd += 1440;

  const dinnerDeduction = Math.max(
    0,
    Math.min(end, dinnerEnd) -
    Math.max(Math.max(start, overtimeStart), dinnerStart)
  );

  const dinnerMinutes = Math.min(30, dinnerDeduction);

  if (otMinutes > 0 && dinnerMinutes > 0) {
    otMinutes = Math.max(0, otMinutes - dinnerMinutes);
    breakHours += dinnerMinutes / 60;
  }

  if ((type === "sunday" || type === "holiday") && hours >= 5) {
    const lunch = Math.max(0, Number(s.lunchBreak) || 0);
    const lunchMinutes = Math.min(otMinutes, lunch * 60);

    otMinutes -= lunchMinutes;
    breakHours += lunchMinutes / 60;
  }

  const ot = otMinutes / 60;
  const hourlyRate = Number(s.basic) / Number(s.divisor);
  const pay = ot * rate * hourlyRate;

  return {
    hours,
    ot,
    pay,
    breakHours,
    netHours: Math.max(0, hours - breakHours)
  };
}

function getMonthSummary() {
  let present = 0;
  let ot = 0;
  let otPay = 0;
  let missedSpecialDays = 0;

  for (let d = 1; d <= days(); d++) {
    const date = month + "-" + String(d).padStart(2, "0");
    const r = rec(date);
    const c = calculate(date);

    if (countsAsPresentDay(date)) {
      present++;
    } else if (isSpecialOtDay(date) && r.in && r.out && c.ot > 0) {
      missedSpecialDays++;
    }

    ot += c.ot;
    otPay += c.pay;
  }

  const year = month.slice(0, 4);
  const leaveUsage = getMonthLeaveUsage(month);
  const leaveCount = leaveUsage.usedLeaveDays;
  const annualLeaves = getAnnualLeaveUsage(year);
  const leaveBalance = Math.max(0, Number(data.settings.leaveDays) - annualLeaves);

  const s = data.settings;
  const threshold = Number(s.allowanceLimit);

  let attendanceAllowance;
  if (present < threshold) {
    attendanceAllowance = present * Number(s.allowanceBelow);
  } else {
    attendanceAllowance = present * Number(s.allowanceAbove);
  }

  const missedRate = present < threshold
    ? Number(s.allowanceBelow)
    : Number(s.allowanceAbove);

  attendanceAllowance = Math.max(
    0,
    attendanceAllowance - missedSpecialDays * missedRate
  );

  const basic = Number(s.basic);
  const extraDays = Math.max(0, present - threshold);
  const extraPayment = extraDays * Number(s.extraDay);

  const previousUsage = (() => {
    let total = 0;
    for (let m = 1; m < Number(month.slice(5, 7)); m++) {
      const selectedMonth = year + "-" + String(m).padStart(2, "0");
      total += getMonthLeaveUsage(selectedMonth).usedLeaveDays;
    }
    return total;
  })();

  const previousExcess = Math.max(0, previousUsage - Number(s.leaveDays));
  const currentExcess = Math.max(0, previousUsage + leaveUsage.usedLeaveDays - Number(s.leaveDays));
  const noPayLeaveDays = currentExcess - previousExcess;
  const leaveDeduction = noPayLeaveDays * (basic / 30);
  const otherDeductions = getOtherDeductions(month);
  const epf = basic * Number(s.epfRate) / 100;

  const grossSalary =
    basic +
    attendanceAllowance +
    extraPayment +
    otPay -
    leaveDeduction;

  const netSalary = grossSalary - epf - otherDeductions;

  return {
    present,
    ot,
    otPay,
    leaveCount,
    leaveBalance,
    extraDays,
    extraPayment,
    attendanceAllowance,
    dailyAllowance: attendanceAllowance,
    leaveDeduction,
    epf,
    grossSalary,
    noPayLeaveDays,
    otherDeductions,
    salary: netSalary
  };
}

function card(title, value, subtitle = "") {
  return `
    <div class="card">
      <small>${escapeHTML(title)}</small>
      <h2>${value}</h2>
      <p>${escapeHTML(subtitle)}</p>
    </div>
  `;
}

function line(label, value, cls = "") {
  return `
    <div class="rowline">
      <span>${escapeHTML(label)}</span>
      <strong class="${cls}">${value}</strong>
    </div>
  `;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

let html5QrScanner = null;
let activePunchMode = "";

async function stopQrScanner() {
  if (html5QrScanner) {
    try {
      if (html5QrScanner.isScanning) {
        await html5QrScanner.stop();
      }
      html5QrScanner.clear();
    } catch (e) {
      console.warn("Scanner stop:", e);
    }
    html5QrScanner = null;
  }
}

function navigate(tab) {
  stopQrScanner();
  activePunchMode = "";
  currentTab = tab;

  document.querySelectorAll(".nav-btn").forEach(button => {
    const isActive = button.dataset.tab === tab;
    button.classList.toggle("active", isActive);
    if (isActive && window.innerWidth <= 700) {
      button.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  });

  const titleEl = document.getElementById("pageTitle");
  if (titleEl) {
    titleEl.textContent =
      tab === "punch"
        ? "Punch Attend"
        : tab.charAt(0).toUpperCase() + tab.slice(1);
  }

  const subEl = document.getElementById("pageSubtitle");
  if (subEl) {
    subEl.textContent = pages[tab] || "";
  }

  syncPeriodControls();
  render(tab);
}

document.querySelectorAll(".nav-btn").forEach(button => {
  button.addEventListener("click", () => navigate(button.dataset.tab));
});

function render(tab = currentTab) {
  const content = getContentEl();
  if (!content) return;

  if (tab === "punch") {
    renderPunch();
    return;
  }

  const m = getMonthSummary();
  const s = data.settings;

  if (tab === "dashboard") {
    content.innerHTML = `
      <div class="grid">
        ${card("Basic Salary", money(s.basic), "Monthly basic salary")}
        ${card("OT Hours", m.ot.toFixed(2) + " H", "Calculated overtime")}
        ${card("Leave Balance", m.leaveBalance + " Days", "Annual leave remaining")}
        ${card("Net Salary", money(m.salary), "After EPF deduction")}
      </div>

      <div class="grid">
        ${card("Present Days", m.present, month)}
        ${card("Attendance Allowance", money(m.attendanceAllowance), "Monthly attendance allowance")}
        ${card("OT Payment", money(m.otPay), "Overtime earnings")}
        ${card("Leaves Taken", m.leaveCount, month)}
        ${card("Late Count", getMonthlyLateCount(month), month)}
      </div>

      <div class="panel">
        <h3>Monthly Attendance Overview (${month})</h3>
        ${line("Attendance", m.present + " Days")}
        ${line("Overtime Hours", m.ot.toFixed(2) + " H")}
        ${line("Overtime Payment", money(m.otPay))}
        ${line("Attendance Allowance", money(m.attendanceAllowance))}
        ${line("Gross Salary", money(m.grossSalary))}
        ${line("EPF", money(m.epf))}
        ${line("No-Pay Leave Deduction", money(m.leaveDeduction))}
        ${line("Other Deductions", money(m.otherDeductions))}
        ${line("Net Salary", money(m.salary), "total")}
      </div>

      <div class="panel">
        <h3>Quick Actions</h3>
        <button class="action" onclick="navigate('attendance')">Open Attendance</button>
        <button class="secondary" onclick="navigate('leaves')">Add Leave</button>
        <button class="secondary" onclick="navigate('holidays')">Add Holiday</button>
      </div>
    `;
  }

  if (tab === "attendance") {
    let rows = "";

    for (let d = 1; d <= days(); d++) {
      const date = month + "-" + String(d).padStart(2, "0");
      const r = rec(date);
      const c = calculate(date);

      const type = dayType(date);
      const isLeave = data.leaves.some(l => l.date === date);

      let rowClasses = [];
      if (type === "sunday") rowClasses.push("sunday-day");
      else if (type === "saturday") rowClasses.push("saturday-day");
      else if (type === "holiday" && holidayType(date) === "poya") rowClasses.push("poya-day");
      else if (type === "holiday" && holidayType(date) === "mercantile") rowClasses.push("mercantile-day");
      if (isLeave) rowClasses.push("leave-attendance");

      const dayName = new Date(date + "T12:00:00")
        .toLocaleDateString("en", { weekday: "short" });

      rows += `
        <tr class="${rowClasses.join(" ")}">
          <td>
            ${date}
            ${getLeaveStatusText(date)
              ? `<small class="day-status ${
                  isLeave
                    ? "status-annual"
                    : isHoliday(date)
                      ? "status-holiday"
                      : getAttendanceStatus(date) === "short"
                        ? "status-short"
                        : getAttendanceStatus(date) === "half"
                          ? "status-half"
                          : "status-late"
                }">${escapeHTML(getLeaveStatusText(date))}</small>`
              : ""}
          </td>
          <td>${dayName}</td>
          <td>
            <button type="button" class="time-pill-btn ${r.in ? "has-val" : ""}" onclick="openTimePicker('${date}','in')">
              ${r.in ? escapeHTML(format12Hour(r.in)) : "--:--"}
            </button>
          </td>
          <td>
            <button type="button" class="time-pill-btn ${r.out ? "has-val" : ""}" onclick="openTimePicker('${date}','out')">
              ${r.out ? escapeHTML(format12Hour(r.out)) : "--:--"}
            </button>
          </td>
          <td>${c.hours.toFixed(2)}</td>
          <td>${c.ot.toFixed(2)}</td>
          <td>${money(c.pay)}</td>
        </tr>
      `;
    }

    content.innerHTML = `
      <div class="panel">
        <div class="form-row">
          <span class="badge">PERIOD: ${escapeHTML(month)}</span>
          <span class="badge">AUTO CALCULATION</span>
        </div>
        ${line("Basic Salary", money(s.basic))}
        ${line("Total OT", m.ot.toFixed(2) + " Hours")}
        ${line("OT Payment", money(m.otPay))}
      </div>

      <div class="panel">
        <h3>Daily Attendance Records (${month})</h3>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Date</th><th>Day</th><th>IN</th><th>OUT</th>
                <th>Working Hours</th><th>OT Hours</th><th>OT Payment</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (tab === "salary") {
    content.innerHTML = `
      <div class="grid">
        ${card("Basic Salary", money(s.basic))}
        ${card("OT Payment", money(m.otPay))}
        ${card("Present Days", m.present)}
        ${card("Net Salary", money(m.salary))}
      </div>

      <div class="panel">
        <h3>Salary Breakdown (${month})</h3>
        ${line("Basic Salary", money(s.basic))}
        ${line("Attendance Allowance", money(m.attendanceAllowance))}
        ${line("Extra Day Payment", money(m.extraPayment))}
        ${line("Overtime Payment", money(m.otPay))}
        ${line("No-Pay Leave Days", m.noPayLeaveDays + " Days")}
        ${line("No-Pay Leave Deduction", money(m.leaveDeduction))}
        ${line("Other Deductions", money(m.otherDeductions))}
        ${line("Gross Salary", money(m.grossSalary))}
        ${line("EPF Deduction", money(m.epf))}
        ${line("NET SALARY", money(m.salary), "total")}
      </div>
    `;
  }

  if (tab === "leaves") {
    const usage = getMonthLeaveUsage(month);
    const shortRemaining = Math.max(
      0,
      getFreeShortLeaveCount() - usage.shortDates.length
    );
    const year = month.slice(0, 4);
    const annualTaken = getAnnualLeaveUsage(year);

    content.innerHTML = `
      <div class="grid">
        ${card("Annual Leave Allowance", s.leaveDays + " Days", "Per year")}
        ${card("Leaves Taken", annualTaken + " Days", "Used in " + year)}
        ${card("Leave Balance", m.leaveBalance + " Days", "Remaining")}
        ${card("Short Leave Used", usage.shortDates.length, month)}
        ${card("Short Leave Remaining", shortRemaining, "This month")}
        ${card("Late Count", getMonthlyLateCount(month), "This month")}
      </div>

      <div class="panel">
        <h3>Monthly Short Leave Records - ${month}</h3>
        ${
          usage.shortDates.map(date => `
            <div class="rowline">
              <span class="short-leave-record">${escapeHTML(date)}</span>
              <strong class="${
                usage.excessShortDates.includes(date)
                  ? "half-leave-record"
                  : "short-leave-record"
              }">
                ${
                  usage.excessShortDates.includes(date)
                    ? "0.5 Annual Leave Deducted"
                    : "Short Leave"
                }
              </strong>
            </div>
          `).join("") || "No Short Leaves recorded"
        }
      </div>

      <div class="panel">
        <h3>Half Day Records - ${month}</h3>
        ${
          usage.halfDayDates.map(date => `
            <div class="rowline">
              <span>${escapeHTML(date)}</span>
              <strong class="half-leave-record">0.5 Annual Leave</strong>
            </div>
          `).join("") || "No Half Days recorded"
        }
      </div>

      <div class="panel">
        <h3>Add New Annual Leave</h3>
        <div class="form-row">
          <label>Date
            <input type="date" id="leaveDate" value="${month}-01">
          </label>
          <button class="action" onclick="addLeave()">Add Leave</button>
        </div>
      </div>

      <div class="panel">
        <h3>Annual Leave Records</h3>
        ${
          data.leaves.map((l, i) => `
            <div class="rowline leave-day">
              <span>${escapeHTML(l.date)}</span>
              <button class="secondary" onclick="removeLeave(${i})">Delete</button>
            </div>
          `).join("") || "No annual leaves recorded"
        }
      </div>
    `;
  }

  if (tab === "holidays") {
    content.innerHTML = `
      <div class="panel">
        <h3>Add Company Holiday</h3>
        <div class="form-row">
          <label>Date<input type="date" id="holidayDate" value="${month}-01"></label>
          <label>Holiday Name<input id="holidayName" placeholder="Holiday name"></label>
          <label>Type
            <select id="holidayType">
              <option value="poya">Poya</option>
              <option value="mercantile">Mercantile</option>
              <option value="company">Company Holiday</option>
            </select>
          </label>
          <button class="action" onclick="addHoliday()">Add Holiday</button>
        </div>
      </div>

      <div class="panel">
        <h3>Holiday Calendar</h3>
        ${data.holidays.map((h, i) => `
          <div class="rowline">
            <span>${escapeHTML(h.date)} — ${escapeHTML(h.name)} (${escapeHTML(h.type)})</span>
            <button class="secondary" onclick="removeHoliday(${i})">Delete</button>
          </div>
        `).join("") || "No holidays added"}
      </div>
    `;
  }

  if (tab === "settings") {
    content.innerHTML = `
      <div class="panel">
        <h3>Payroll Settings</h3>
        ${settingField("basic", "Basic Salary")}
        ${settingField("divisor", "Hourly Divisor")}
        ${settingField("weekday", "Normal OT Multiplier")}
        ${settingField("sunday", "Sunday / Mercantile Multiplier")}
        ${settingField("poya", "Poya OT Multiplier")}
        ${settingField("allowance", "Allowance at 24 Days")}
        ${settingField("allowanceBelow", "Allowance Below 24 Days")}
        ${settingField("allowanceAbove", "Allowance Per Extra Day")}
        ${settingField("extraDay", "Extra Day Payment")}
        ${settingField("leaveDays", "Annual Leave Days")}
        ${settingField("monthlyShortLeaveCount", "Free Short Leave Count Per Month")}
        ${settingField("epfRate", "EPF Percentage")}
        ${settingField("allowanceLimit", "Allowance Day Threshold")}
      </div>

      <div class="panel">
        <h3>Working Time Settings</h3>
        ${settingField("normalStart", "Normal OT Start Time", "time")}
        ${settingField("saturdayStart", "Saturday OT Start Time", "time")}
        ${settingField("dinnerStart", "Dinner Start Time", "time")}
        ${settingField("dinnerEnd", "Dinner End Time", "time")}
        ${settingField("lunchBreak", "Sunday / Holiday Lunch Break (Hours)")}
      </div>

      <div class="panel">
        <h3>QR Attendance Settings</h3>
        ${settingField("qrSecretCode", "Required QR Code Value", "text")}
        <p class="muted">When scanning a QR code in Punch Attend, attendance will only be marked if the scanned QR matches this exact value (e.g. 1111).</p>
      </div>

      <div class="panel">
        <h3>Login Settings</h3>
        <div class="form-row">
          <label>Username
            <input id="newUsername" value="${escapeHTML(s.username)}">
          </label>
          <label>New Password
            <input id="newPassword" type="password" placeholder="Minimum 8 characters">
          </label>
          <button class="action" onclick="changeCredentials()">Save Login</button>
        </div>
        <p class="muted">Password is stored as a hash in this browser. This local login is not server-side security.</p>
      </div>

      <div class="panel">
        <h3>Firebase Cloud & Backup</h3>
        <p class="muted">Connected to: <strong>${escapeHTML(FIREBASE_DB_URL)}</strong></p>
        <div class="form-row">
          <button class="action" onclick="pushToFirebase(true)">Sync to Firebase Now</button>
          <button class="secondary" onclick="pullFromFirebase().then(ok => { if (ok) { toast('Loaded from Firebase'); render(currentTab); } else { toast('No cloud data or offline'); } })">Pull from Firebase</button>
        </div>
      </div>

      <div class="panel">
        <h3>Data Backup (${window.showDirectoryPicker ? "PC & Phone" : "Phone Download"})</h3>
        <p class="muted">${window.showDirectoryPicker
          ? "Choose the main AttendPro project folder once. The application will create the AttendPro-Backups folder inside it."
          : "On mobile phones, use Download Backup to save your data file directly to your phone."}</p>
        ${window.showDirectoryPicker ? `<button class="action" onclick="selectBackupFolder()">Select AttendPro Folder</button>
        <button class="secondary" onclick="dailyBackup(true)">Backup Now</button>` : ""}
        <button class="${window.showDirectoryPicker ? "secondary" : "action"}" onclick="downloadBackup()">Download Backup</button>
        ${window.showDirectoryPicker ? `<p class="muted" id="backupStatus">Backup folder not selected.</p>` : ""}
      </div>
    `;
  }

  if (tab === "deductions") {
    renderDeductions();
    return;
  }

  if (tab === "reports") {
    content.innerHTML = `
      <div class="panel">
        <h3>Monthly Report (${month})</h3>
        <div class="form-row">
          <button class="action" onclick="downloadReport()">Download CSV</button>
          <button class="secondary" onclick="window.print()">Print Report</button>
        </div>
        ${line("Present Days", m.present)}
        ${line("OT Hours", m.ot.toFixed(2))}
        ${line("OT Payment", money(m.otPay))}
        ${line("Attendance Allowance", money(m.attendanceAllowance))}
        ${line("Gross Salary", money(m.grossSalary))}
        ${line("EPF", money(m.epf))}
        ${line("No-Pay Deduction", money(m.leaveDeduction))}
        ${line("Other Deductions", money(m.otherDeductions))}
        ${line("Net Salary", money(m.salary), "total")}
      </div>

      <div class="panel">
        <h3>Backup & Restore</h3>
        <button class="action" onclick="downloadBackup()">Download Backup</button>
        <button class="secondary" onclick="document.getElementById('restore').click()">Restore Backup</button>
        <input type="file" id="restore" accept=".json" hidden onchange="restoreBackup(event)">
      </div>
    `;
  }
}

function settingField(key, label, type = "number") {
  return `
    <div class="rowline">
      <label>${escapeHTML(label)}</label>
      <input type="${type}" value="${escapeHTML(data.settings[key])}"
        onchange="updateSetting('${key}',this.value)">
    </div>
  `;
}

function renderDeductions() {
  const content = getContentEl();
  if (!content) return;
  const list = data.deductions || [];

  content.innerHTML = `
    <div class="panel">
      <h3>Add Salary Deduction</h3>
      <div class="form-row">
        <label>Deduction Name
          <input id="deductionName" placeholder="Donation, Meal, Medical">
        </label>
        <label>Amount (Rs.)
          <input id="deductionAmount" type="number" min="0.01" step="0.01" placeholder="1000">
        </label>
        <label>Deduction Type
          <select id="deductionType">
            <option value="once">One Time Only</option>
            <option value="monthly">Every Month</option>
          </select>
        </label>
        <label>Starting / Deduction Month
          <input type="month" id="deductionMonth" value="${month}">
        </label>
        <button class="action" onclick="addDeduction()">Add Deduction</button>
      </div>
      <p class="muted">
        One Time Only: Selected month only.
        Every Month: Starting from selected month, deduction continues every month until deleted.
      </p>
    </div>

    <div class="panel">
      <h3>Deduction Summary - ${month}</h3>
      ${line("Total Monthly Deductions", money(getOtherDeductions(month)))}
    </div>

    <div class="panel">
      <h3>All Deduction Records</h3>
      ${list.map((item, index) => `
        <div class="rowline">
          <div>
            <strong>${escapeHTML(item.name)}</strong>
            <br>
            <small class="muted">
              ${item.type === "monthly"
                ? "Every Month from " + escapeHTML(item.month)
                : "One Time - " + escapeHTML(item.month)}
            </small>
            <br>
            <strong>${money(item.amount)}</strong>
          </div>
          <button class="secondary" onclick="removeDeduction(${index})">Delete</button>
        </div>
      `).join("") || "No deductions added"}
    </div>
  `;
}

function addDeduction() {
  const name = document.getElementById("deductionName").value.trim();
  const amount = Number(document.getElementById("deductionAmount").value);
  const type = document.getElementById("deductionType").value;
  const selectedMonth = document.getElementById("deductionMonth").value;

  if (!name || !selectedMonth || !/^\d{4}-\d{2}$/.test(selectedMonth)) {
    return toast("Enter all deduction details");
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return toast("Enter a valid deduction amount");
  }

  data.deductions ||= [];
  data.deductions.push({
    id: Date.now() + Math.random(),
    name,
    amount,
    type,
    month: selectedMonth
  });

  save(true);
  renderDeductions();
}

function getOtherDeductions(selectedMonth) {
  return (data.deductions || []).reduce((total, item) => {
    const applies =
      item.type === "once"
        ? item.month === selectedMonth
        : item.type === "monthly" && item.month <= selectedMonth;

    return total + (applies ? Number(item.amount) || 0 : 0);
  }, 0);
}

function removeDeduction(index) {
  if (!confirm("Delete this deduction?")) return;
  data.deductions.splice(index, 1);
  save(true);
  renderDeductions();
}

function changeMonth(value, tab = currentTab) {
  if (!/^\d{4}-\d{2}$/.test(value)) return;
  month = value;
  syncPeriodControls();
  render(tab);
}

function updateRecord(date, key, value) {
  if (!["in", "out"].includes(key)) return;

  rec(date)[key] = value;
  save(false);

  const active = document.activeElement;
  if (active && active.tagName === "INPUT" && active.type === "time") {
    const input = active;
    input.dataset.pendingRefresh = "true";
    return;
  }

  render("attendance");
}

document.addEventListener("focusout", event => {
  if (event.target?.dataset?.pendingRefresh === "true") {
    delete event.target.dataset.pendingRefresh;
    if (currentTab === "attendance") render("attendance");
  }
});

function updateSetting(key, value) {
  const oldValue = data.settings[key];

  if (value === "") {
    toast("Enter a value");
    render("settings");
    return;
  }

  if (typeof oldValue === "number" && !Number.isFinite(Number(value))) {
    toast("Invalid number");
    render("settings");
    return;
  }

  if (typeof oldValue === "number" && Number(value) < 0) {
    toast("Negative values are not allowed");
    render("settings");
    return;
  }

  if (key === "divisor" && Number(value) === 0) {
    toast("Hourly divisor cannot be zero");
    render("settings");
    return;
  }

  data.settings[key] =
    typeof oldValue === "number" ? Number(value) : value;

  save();
  render("settings");
}

function addLeave() {
  const date = document.getElementById("leaveDate").value;
  if (!date) return toast("Select a leave date");
  if (data.leaves.some(l => l.date === date)) return toast("Leave already exists");

  data.leaves.push({ date });
  data.leaves.sort((a, b) => a.date.localeCompare(b.date));

  save(true);
  render("leaves");
}

function removeLeave(index) {
  if (!confirm("Delete this leave record?")) return;
  data.leaves.splice(index, 1);
  save(true);
  render("leaves");
}

function addHoliday() {
  const date = document.getElementById("holidayDate").value;
  const name = document.getElementById("holidayName").value.trim();
  const type = document.getElementById("holidayType").value;

  if (!date || !name) return toast("Enter holiday details");

  data.holidays = data.holidays.filter(h => h.date !== date);
  data.holidays.push({ date, name, type });
  data.holidays.sort((a, b) => a.date.localeCompare(b.date));

  save(true);
  render("holidays");
}

function removeHoliday(index) {
  if (!confirm("Delete this holiday?")) return;
  data.holidays.splice(index, 1);
  save(true);
  render("holidays");
}

function sha256Fallback(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const asciiBitLength = ascii.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};

  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  ascii += "\x80";
  while ((ascii.length % 64) - 56) ascii += "\x00";
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 = hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) + k[i] +
        (w[i] = i < 16 ? w[i] : (
          w[i - 16] + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
          w[i - 7] + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
        ) | 0);
      const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash.unshift((temp1 + temp2) | 0);
      hash.pop();
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

async function hashPassword(password) {
  if (window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(password);
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  const utf8 = unescape(encodeURIComponent(password));
  return sha256Fallback(utf8);
}

async function login(username, password) {
  const hashed = await hashPassword(password);
  return (
    username === data.settings.username &&
    hashed === data.settings.password
  );
}

async function changeCredentials() {
  const username = document.getElementById("newUsername").value.trim();
  const password = document.getElementById("newPassword").value;

  if (!username) return toast("Enter username");
  if (password && password.length < 8) {
    return toast("Password must have at least 8 characters");
  }

  try {
    data.settings.username = username;
    if (password) {
      data.settings.password = await hashPassword(password);
    }
    save();
    toast("Login settings updated");
    render("settings");
  } catch (error) {
    console.error(error);
    toast("Could not update password");
  }
}

function csvEscape(value) {
  return '"' + String(value ?? "").replace(/"/g, '""') + '"';
}

function downloadReport() {
  const m = getMonthSummary();
  const rows = [
    ["Date", "Day", "IN", "OUT", "Working Hours", "OT Hours", "OT Payment"]
  ];

  for (let d = 1; d <= days(); d++) {
    const date = month + "-" + String(d).padStart(2, "0");
    const r = rec(date);
    const c = calculate(date);

    rows.push([
      date,
      new Date(date + "T12:00:00").toLocaleDateString("en", { weekday: "long" }),
      r.in,
      r.out,
      c.hours.toFixed(2),
      c.ot.toFixed(2),
      c.pay.toFixed(2)
    ]);
  }

  rows.push([]);
  rows.push(["MONTHLY SALARY SUMMARY"]);
  rows.push(["No-Pay Leave Days", m.noPayLeaveDays]);
  rows.push(["No-Pay Leave Deduction", m.leaveDeduction.toFixed(2)]);
  rows.push(["Other Deductions", m.otherDeductions.toFixed(2)]);
  rows.push(["Gross Salary", m.grossSalary.toFixed(2)]);
  rows.push(["EPF", m.epf.toFixed(2)]);
  rows.push(["Net Salary", m.salary.toFixed(2)]);

  const csv = "\uFEFF" + rows.map(row =>
    row.map(csvEscape).join(",")
  ).join("\r\n");

  downloadFile(csv, "Attendance-" + month + ".csv", "text/csv;charset=utf-8");
}

function downloadBackup() {
  downloadFile(
    JSON.stringify(data, null, 2),
    BACKUP_NAME,
    "application/json"
  );
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function restoreBackup(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const restored = JSON.parse(reader.result);

      if (
        !restored ||
        typeof restored !== "object" ||
        !restored.settings ||
        !restored.records ||
        typeof restored.records !== "object"
      ) {
        throw new Error("Invalid backup");
      }

      if (!confirm("Restore backup? Current data will be replaced.")) {
        event.target.value = "";
        return;
      }

      data = normalizeDataStructure(restored);

      save(false);
      toast("Backup restored successfully");
      navigate("punch");
      scheduleBackup();
    } catch (error) {
      console.error(error);
      toast("Invalid backup file");
    }
    event.target.value = "";
  };

  reader.onerror = () => {
    toast("Could not read backup file");
    event.target.value = "";
  };

  reader.readAsText(file);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("AttendProFiles", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("handles");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveFolderHandle(handle) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("handles", "readwrite");
    transaction.objectStore("handles").put(handle, "backupFolder");
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

async function getFolderHandle() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("handles", "readonly");
    const request = transaction.objectStore("handles").get("backupFolder");
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function selectBackupFolder() {
  if (!window.showDirectoryPicker) {
    toast("Use Chrome or Edge for automatic PC backup");
    return;
  }

  try {
    const projectFolder = await window.showDirectoryPicker({ mode: "readwrite" });
    backupDirectory = await projectFolder.getDirectoryHandle(BACKUP_FOLDER, { create: true });
    await saveFolderHandle(backupDirectory);
    const permission = await backupDirectory.requestPermission({ mode: "readwrite" });

    if (permission !== "granted") {
      toast("Backup folder permission not granted");
      backupReady = false;
      return;
    }

    backupReady = true;
    const status = document.getElementById("backupStatus");
    if (status) status.textContent = "Automatic PC backup is enabled.";
    toast("Backup folder created successfully");
    await dailyBackup(true);
  } catch (error) {
    if (error.name !== "AbortError") {
      console.error(error);
      toast("Could not select backup folder");
    }
  }
}

async function restoreFolderPermission() {
  try {
    backupDirectory = await getFolderHandle();
    if (!backupDirectory) return;
    const permission = await backupDirectory.queryPermission({ mode: "readwrite" });
    backupReady = permission === "granted";
    if (backupReady) await dailyBackup(true);
  } catch (error) {
    console.error("Backup permission:", error);
    backupReady = false;
  }
}

async function dailyBackup(force = false) {
  if (!backupDirectory || !backupReady) return;

  try {
    const fileHandle = await backupDirectory.getFileHandle(BACKUP_NAME, { create: true });
    const writer = await fileHandle.createWritable();
    await writer.write(JSON.stringify(data, null, 2));
    await writer.close();

    data.backupDate = localDate();
    localStorage.setItem(KEY, JSON.stringify(data));

    const status = document.getElementById("backupStatus");
    if (status) status.textContent = "Last backup: " + new Date().toLocaleString();
    if (force) toast("PC backup completed");
  } catch (error) {
    console.error("Backup error:", error);
    backupReady = false;
    toast("Backup failed. Please check folder permission.");
  }
}

function scheduleBackup() {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(() => {
    if (backupReady) dailyBackup();
  }, 1200);
}

function currentTimeHHMM() {
  const d = new Date();
  return [
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0")
  ].join(":");
}

function renderPunch() {
  const content = getContentEl();
  if (!content) return;

  const today = localDate();
  const todayRec = rec(today);
  const c = calculate(today);

  content.innerHTML = `
    <div class="panel punch-box">
      <h3>Quick Attendance Punch</h3>
      <p class="punch-prompt">Please Select</p>
      <p class="punch-date-info">Today: <strong>${escapeHTML(today)}</strong></p>

      <div class="punch-btn-group">
        <button type="button" class="punch-btn punch-in-btn ${activePunchMode === "in" ? "active-mode" : ""}" onclick="startPunchScanner('in')">
          <span>IN</span>
          <small>${todayRec.in ? "Marked: " + escapeHTML(todayRec.in) : "Tap to Scan"}</small>
        </button>

        <button type="button" class="punch-btn punch-out-btn ${activePunchMode === "out" ? "active-mode" : ""}" onclick="startPunchScanner('out')">
          <span>OUT</span>
          <small>${todayRec.out ? "Marked: " + escapeHTML(todayRec.out) : "Tap to Scan"}</small>
        </button>
      </div>

      <div class="punch-btn-group direct-punch-group">
        <button type="button" class="punch-btn direct-in-btn" onclick="directPunch('in')">
          <span>IN</span>
          <small>${todayRec.in ? "Marked: " + escapeHTML(todayRec.in) : "Direct IN"}</small>
        </button>

        <button type="button" class="punch-btn direct-out-btn" onclick="directPunch('out')">
          <span>OUT</span>
          <small>${todayRec.out ? "Marked: " + escapeHTML(todayRec.out) : "Direct OUT"}</small>
        </button>
      </div>

      <div id="qrScannerContainer" class="qr-scanner-wrap" style="display:none;">
        <div id="qrModeBanner" class="qr-mode-banner"></div>
        <div id="qrReader"></div>
        <p id="qrStatusText" class="muted" style="margin-top:8px;"></p>
        <button type="button" class="secondary" style="margin-top:10px;width:100%;" onclick="cancelPunchScanner()">Cancel Scanner</button>
      </div>
    </div>

    <div class="panel">
      <h3>Today's Record (${escapeHTML(today)})</h3>
      ${line("IN Time", todayRec.in || "Not marked")}
      ${line("OUT Time", todayRec.out || "Not marked")}
      ${line("Working Hours", c.hours.toFixed(2) + " H")}
      ${line("OT Hours", c.ot.toFixed(2) + " H")}
      <div style="margin-top:14px;">
        <button type="button" class="secondary" style="width:100%;" onclick="navigate('attendance')">Edit in Attendance Sheet</button>
      </div>
    </div>
  `;
}

async function directPunch(mode) {
  if (!["in", "out"].includes(mode)) return;

  await stopQrScanner();
  activePunchMode = "";

  const today = localDate();
  const nowTime = currentTimeHHMM();

  month = today.slice(0, 7);
  syncPeriodControls();

  rec(today)[mode] = nowTime;
  save(false);

  toast(`${mode.toUpperCase()} marked at ${nowTime} (${today})`);
  renderPunch();
}

async function startPunchScanner(mode) {
  if (!["in", "out"].includes(mode)) return;

  if (typeof Html5Qrcode === "undefined") {
    toast("QR Scanner library failed to load. Check internet connection.");
    return;
  }

  await stopQrScanner();
  activePunchMode = mode;

  document.querySelectorAll(".punch-btn").forEach(b => b.classList.remove("active-mode"));
  document.querySelector(mode === "in" ? ".punch-in-btn" : ".punch-out-btn")?.classList.add("active-mode");

  const container = document.getElementById("qrScannerContainer");
  const banner = document.getElementById("qrModeBanner");
  const statusText = document.getElementById("qrStatusText");
  if (!container || !banner) return;

  banner.textContent = mode === "in"
    ? "Scanning QR for IN Time..."
    : "Scanning QR for OUT Time...";
  if (statusText) statusText.textContent = "Starting camera...";
  container.style.display = "block";

  html5QrScanner = new Html5Qrcode("qrReader", {
    experimentalFeatures: {
      useBarCodeDetectorIfSupported: true
    },
    verbose: false
  });

  let isHandlingScan = false;

  const onScanSuccess = async (decodedText) => {
    if (isHandlingScan) return;
    isHandlingScan = true;

    const expectedCode = String(data.settings.qrSecretCode ?? "1111").trim();
    const scannedValue = String(decodedText ?? "").trim();

    if (statusText) statusText.textContent = "Detected: " + scannedValue;

    if (scannedValue !== expectedCode) {
      toast("Invalid QR Code! Scanned: " + scannedValue);
      if (statusText) statusText.textContent = "Wrong QR (" + scannedValue + "). Expected: " + expectedCode;
      setTimeout(() => {
        isHandlingScan = false;
      }, 1200);
      return;
    }

    await stopQrScanner();
    activePunchMode = "";

    const today = localDate();
    const nowTime = currentTimeHHMM();

    month = today.slice(0, 7);
    syncPeriodControls();

    rec(today)[mode] = nowTime;
    save(false);

    toast(`${mode.toUpperCase()} marked at ${nowTime} (${today})`);
    renderPunch();
  };

  const onScanFailure = () => {};

  const config = {
    fps: 15,
    qrbox: (viewfinderWidth, viewfinderHeight) => {
      const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
      const boxSize = Math.max(180, Math.min(300, Math.floor(minEdge * 0.72)));
      return { width: boxSize, height: boxSize };
    },
    aspectRatio: 1.0
  };

  try {
    let cameraTarget = { facingMode: "environment" };

    if (typeof Html5Qrcode.getCameras === "function") {
      const cameras = await Html5Qrcode.getCameras();
      if (cameras && cameras.length > 0) {
        const backCam = cameras.find(c =>
          /back|rear|environment/i.test(c.label || "")
        );
        cameraTarget = (backCam || cameras[cameras.length - 1]).id;
      }
    }

    await html5QrScanner.start(cameraTarget, config, onScanSuccess, onScanFailure);
    if (statusText) statusText.textContent = "Point camera at QR code...";
  } catch (err) {
    try {
      await html5QrScanner.start({ facingMode: "environment" }, config, onScanSuccess, onScanFailure);
      if (statusText) statusText.textContent = "Point camera at QR code...";
      return;
    } catch (fallbackErr) {
      console.error("Camera error:", err, fallbackErr);
      const msg = (fallbackErr && fallbackErr.message) || (err && err.message) || "Camera error";
      if (statusText) statusText.textContent = "Error: " + msg;
      toast("Camera failed: " + msg);
      activePunchMode = "";
    }
  }
}

async function cancelPunchScanner() {
  await stopQrScanner();
  activePunchMode = "";
  const container = document.getElementById("qrScannerContainer");
  if (container) container.style.display = "none";
  document.querySelectorAll(".punch-btn").forEach(b => b.classList.remove("active-mode"));
}

function showLogin() {
  const gate = document.getElementById("loginGate");
  if (!gate) return;
  gate.style.display = "grid";

  const u = document.getElementById("authUsername");
  const p = document.getElementById("authPassword");
  const e = document.getElementById("authError");
  if (u) u.value = "";
  if (p) p.value = "";
  if (e) e.textContent = "";
}

function hideLogin() {
  const gate = document.getElementById("loginGate");
  if (gate) gate.style.display = "none";
}

document.getElementById("loginForm")?.addEventListener(
  "submit",
  async event => {
    event.preventDefault();

    const username = document.getElementById("authUsername").value.trim();
    const password = document.getElementById("authPassword").value;
    const error = document.getElementById("authError");
    const button = document.querySelector(".login-button");

    if (button) {
      button.disabled = true;
      button.textContent = "Checking...";
    }

    try {
      await pullFromFirebase();

      if (!data.settings.password) {
        data.settings.username = DEFAULT_USERNAME;
        data.settings.password = await hashPassword(DEFAULT_PASSWORD);
        save(false);
      }

      const success = await login(username, password);

      if (!success) {
        if (error) error.textContent = "Incorrect username or password";
        return;
      }

      sessionStorage.setItem(AUTH_KEY, "true");

      hideLogin();
      toast("Login successful");
      navigate("punch");

      if (backupDirectory && !backupReady) {
        const permission = await backupDirectory.requestPermission({ mode: "readwrite" });
        backupReady = permission === "granted";
      }

      if (backupReady) await dailyBackup();
    } catch (err) {
      console.error(err);
      if (error) error.textContent = "Login error. Please try again.";
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Login";
      }
    }
  }
);

function logout() {
  stopQrScanner();
  activePunchMode = "";
  sessionStorage.removeItem(AUTH_KEY);
  showLogin();
}

document.getElementById("logoutButton")?.addEventListener("click", logout);
document.getElementById("mobileLogoutBtn")?.addEventListener("click", logout);

function updateClock() {
  const clock = document.getElementById("clock");
  if (clock) {
    clock.textContent = new Date().toLocaleTimeString();
  }
}

setInterval(updateClock, 1000);
updateClock();

document.addEventListener("mousemove", event => {
  const glow = document.getElementById("mouseGlow");
  if (glow) {
    glow.style.left = event.clientX + "px";
    glow.style.top = event.clientY + "px";
  }
});

async function initialize() {
  try {
    syncPeriodControls();

    const pulled = await pullFromFirebase();

    if (!data.settings.password) {
      data.settings.username = DEFAULT_USERNAME;
      data.settings.password = await hashPassword(DEFAULT_PASSWORD);
      save(false);
    } else if (!pulled) {
      localStorage.setItem(KEY, JSON.stringify(data));
    }

    await restoreFolderPermission();

    if (sessionStorage.getItem(AUTH_KEY) === "true") {
      hideLogin();
      navigate("punch");
      scheduleBackup();
    } else {
      showLogin();
    }
  } catch (error) {
    console.error("Initialization error:", error);
    showLogin();
    toast("Application initialization error");
  }
}

initialize();
