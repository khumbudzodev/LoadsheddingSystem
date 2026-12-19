const state = {
  areaId: "",
  areaName: "",
  events: [],
  scheduleStatus: "loading",
  readings: [],
  checks: {},
  page: "overview"
};

const $ = (selector) => document.querySelector(selector);
const dateFormatter = new Intl.DateTimeFormat("en-ZA", { weekday: "long", day: "numeric", month: "long" });
const timeFormatter = new Intl.DateTimeFormat("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false });
const shortDateFormatter = new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", year: "numeric" });
const checklist = [
  ["torch", "Torch or headlamp and spare batteries"],
  ["phone", "Phone charged and power bank ready"],
  ["lighting", "Safe backup lighting available"],
  ["food", "Keep fridge and freezer doors closed during an outage"],
  ["medication", "Essential medication and emergency contacts accessible"],
  ["backup", "Check backup power equipment and follow its safety instructions"]
];
let searchSequence = 0;
let refreshSequence = 0;
let searchTimer;

$("#today-label").textContent = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short", day: "numeric", month: "short", year: "numeric"
}).format(new Date());
$("#reading-date").value = localDateValue(new Date());

function localDateValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function showMessage(message, type) {
  const notice = $("#notice");
  notice.textContent = message;
  notice.classList.toggle("success", type === "success");
  notice.hidden = false;
}

function showError(message) {
  showMessage(message, "error");
}

function clearMessage() {
  $("#notice").hidden = true;
}

function readLocalState() {
  try {
    state.areaId = localStorage.getItem("gridline-area-id") || "";
    state.areaName = localStorage.getItem("gridline-area-name") || "";
    const readings = JSON.parse(localStorage.getItem("gridline-readings") || "[]");
    const checks = JSON.parse(localStorage.getItem("gridline-checklist") || "{}");
    if (!Array.isArray(readings) || !checks || typeof checks !== "object" || Array.isArray(checks)) {
      throw new Error("Saved dashboard data has an unexpected format.");
    }
    state.readings = readings.filter((item) =>
      item && typeof item.id === "string" &&
      (item.type === "electricity" || item.type === "water") &&
      typeof item.date === "string" && Number.isFinite(Number(item.value))
    );
    state.checks = checks;
  } catch (error) {
    state.areaId = "";
    state.areaName = "";
    state.readings = [];
    state.checks = {};
    showError(`Could not load saved browser data: ${error.message}`);
  }
}

function persistLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    showError(`Could not save this change in the browser: ${error.message}`);
    return false;
  }
}

async function getJson(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "The dashboard could not load data.");
    error.code = data.code || "";
    throw error;
  }
  return data;
}

function prettyDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date to be confirmed" : dateFormatter.format(date);
}

function prettyTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : timeFormatter.format(date);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function scheduleCard(event) {
  const start = prettyTime(event.start);
  const end = prettyTime(event.end);
  const time = start && end ? `${start} — ${end}` : start || "Time to be confirmed";
  const note = event.note || "Scheduled interruption";
  return `<article class="card schedule-item">
    <div class="schedule-item-top"><span>POWER OUTAGE</span><span class="stage-chip">SCHEDULED</span></div>
    <div class="schedule-date">${prettyDate(event.start)}</div>
    <div class="schedule-time">${time}</div>
    <div class="schedule-note" title="${escapeHtml(note)}">${escapeHtml(note)}</div>
  </article>`;
}

function futureEvents() {
  const now = Date.now();
  return state.events.filter((event) => {
    const start = new Date(event.start).getTime();
    return Number.isFinite(start) && start >= now;
  }).sort((a, b) => new Date(a.start) - new Date(b.start));
}

function renderScheduleViews() {
  if (state.scheduleStatus !== "available") {
    const messages = {
      loading: ["Loading area schedule…", "Loading schedule…"],
      "not-configured": ["Connect a live data source to load outage times.", "Connect live grid data to view schedules."],
      "area-required": ["Choose an area to see its schedule.", "Select an area above to load its schedule."],
      error: ["The area schedule could not be loaded.", "Schedule unavailable. Try refreshing."]
    };
    const copy = messages[state.scheduleStatus] || messages.error;
    $("#overview-schedule-list").innerHTML = `<div class="card schedule-empty">${copy[0]}</div>`;
    $("#schedule-list").innerHTML = `<div class="card schedule-empty">${copy[1]}</div>`;
    $("#schedule-count").textContent = "";
    $("#next-outage").innerHTML = `<div class="no-outages">${state.scheduleStatus === "area-required" ? "Choose your area first" : "Schedule unavailable"}</div>`;
    $("#outage-duration").textContent = state.scheduleStatus === "area-required"
      ? "Search for a suburb or town above"
      : "Live area information is not available";
    return;
  }

  const events = futureEvents();
  if (!events.length) {
    const empty = '<div class="card schedule-empty">No upcoming interruptions are listed for this area.</div>';
    $("#overview-schedule-list").innerHTML = empty;
    $("#schedule-list").innerHTML = empty;
    $("#schedule-count").textContent = "No upcoming outages found.";
    $("#next-outage").innerHTML = '<div class="no-outages">No outage scheduled</div>';
    $("#outage-duration").textContent = "We’ll keep checking for updates";
    return;
  }

  $("#overview-schedule-list").innerHTML = events.slice(0, 3).map(scheduleCard).join("");
  const range = $("#schedule-range").value;
  const cutoff = range === "all" ? Infinity : Date.now() + Number(range) * 24 * 60 * 60 * 1000;
  const visibleEvents = events.filter((event) => new Date(event.start).getTime() <= cutoff);
  $("#schedule-list").innerHTML = visibleEvents.length
    ? visibleEvents.slice(0, 30).map(scheduleCard).join("")
    : '<div class="card schedule-empty">No outages are listed in this date range.</div>';
  $("#schedule-count").textContent = `${visibleEvents.length} upcoming ${visibleEvents.length === 1 ? "outage" : "outages"}${visibleEvents.length > 30 ? " · showing the first 30" : ""}`;

  const first = events[0];
  const start = prettyTime(first.start);
  const end = prettyTime(first.end);
  $("#next-outage").innerHTML = `<div class="next-date">${prettyDate(first.start)}</div>
    <div class="next-time">${start}${end ? ` — ${end}` : ""}</div>
    <div class="next-note">${escapeHtml(first.note || "Scheduled interruption")}</div>`;
  $("#outage-duration").textContent = start && end
    ? `${start} to ${end} · local time`
    : "Check the area schedule for more information";
}

function setScheduleState(status, events) {
  state.scheduleStatus = status;
  state.events = events || [];
  renderScheduleViews();
}

function showNotConnected() {
  $("#connection-label").textContent = "NOT CONNECTED";
  $("#connection-label").parentElement.classList.add("offline");
  $(".status-card").classList.add("not-connected");
  $("#stage-number").textContent = "—";
  $("#stage-caption").textContent = "Live grid data not connected";
  $("#grid-condition").textContent = "Connect EskomSePush";
  $("#last-checked").textContent = "—";
  $("#status-tag").textContent = "SETUP REQUIRED";
  $("#setup-banner").hidden = false;
  $("#footer-updated").textContent = "Live feed not connected";
  $("#area-current").textContent = "Connect live data to search for areas";
  setScheduleState("not-configured", []);
}

async function refreshDashboard() {
  const requestSequence = ++refreshSequence;
  $("#connection-label").textContent = "UPDATING";
  $("#refresh-button").classList.add("spinning");
  clearMessage();
  try {
    const data = await getJson("/api/status");
    if (requestSequence !== refreshSequence) return;
    if (data.source !== "eskomsepush" || !data.status) {
      throw new Error("The live grid service returned an unexpected response.");
    }
    const status = data.status;
    const stage = Number(status.stage);
    if (!Number.isInteger(stage) || stage < 0) throw new Error("The grid status response was invalid.");

    $("#setup-banner").hidden = true;
    $("#connection-label").textContent = "LIVE DATA";
    $("#connection-label").parentElement.classList.remove("offline");
    $(".status-card").classList.remove("not-connected");
    $("#stage-number").textContent = stage === 0 ? "0" : String(stage).padStart(2, "0");
    $("#stage-caption").textContent = stage === 0 ? "No load-shedding" : (status.name || `Stage ${stage}`);
    $("#grid-condition").textContent = stage === 0 ? "Supply is stable" : `Load-shedding at stage ${stage}`;
    $("#last-checked").textContent = status.updated ? prettyTime(status.updated) : "Just now";
    $("#status-tag").textContent = stage === 0 ? "ALL CLEAR" : `STAGE ${stage}`;
    $("#footer-updated").textContent = `Updated ${timeFormatter.format(new Date())}`;

    if (!state.areaId && data.area_id) state.areaId = data.area_id;
    if (state.areaId) {
      try {
        const areaData = await getJson(`/api/area?id=${encodeURIComponent(state.areaId)}`);
        if (requestSequence !== refreshSequence) return;
        const area = areaData.area || {};
        state.areaName = area.name || state.areaName;
        $("#area-current").textContent = [area.name, area.region].filter(Boolean).join(" · ") || state.areaName;
        $("#schedule-area").textContent = area.name || state.areaName || "your selected area";
        $("#schedule-tag").textContent = area.name ? area.name.toUpperCase().slice(0, 18) : "YOUR AREA";
        setScheduleState("available", areaData.events || []);
      } catch (error) {
        if (requestSequence !== refreshSequence) return;
        setScheduleState("error", []);
        showError(error.message);
      }
    } else {
      $("#area-current").textContent = "Search to choose your area";
      $("#schedule-area").textContent = "an area you select";
      $("#schedule-tag").textContent = "AREA REQUIRED";
      setScheduleState("area-required", []);
    }
  } catch (error) {
    if (requestSequence !== refreshSequence) return;
    if (error.code === "api_key_required") {
      showNotConnected();
    } else {
      $("#connection-label").textContent = "OFFLINE";
      $("#connection-label").parentElement.classList.add("offline");
      $(".status-card").classList.add("not-connected");
      $("#setup-banner").hidden = true;
      $("#footer-updated").textContent = "Unable to update";
      setScheduleState("error", []);
      showError(error.message);
    }
  } finally {
    if (requestSequence === refreshSequence) $("#refresh-button").classList.remove("spinning");
  }
}

async function searchAreas() {
  const query = $("#area-search").value.trim();
  const requestSequence = ++searchSequence;
  if (query.length < 2) {
    $("#search-results").innerHTML = "";
    showError("Enter at least 2 characters to search for an area.");
    return;
  }
  clearMessage();
  $("#search-results").innerHTML = '<div class="search-result">Searching areas…</div>';
  try {
    const data = await getJson(`/api/areas?q=${encodeURIComponent(query)}`);
    if (requestSequence !== searchSequence) return;
    const areas = data.areas || [];
    $("#search-results").innerHTML = areas.length
      ? areas.map((area) => `<button class="search-result" role="option" aria-selected="false" data-id="${escapeHtml(area.id)}" data-name="${escapeHtml(area.name)}">
          ${escapeHtml(area.name)}<small>${escapeHtml(area.region || "South Africa")}</small>
        </button>`).join("")
      : '<div class="search-result">No areas found. Try a nearby town or suburb.</div>';
  } catch (error) {
    if (requestSequence !== searchSequence) return;
    $("#search-results").innerHTML = "";
    showError(error.message);
  }
}

function showPage(page, updateHistory) {
  const validPages = ["overview", "schedule", "utilities", "readiness"];
  if (!validPages.includes(page)) page = "overview";
  state.page = page;
  document.querySelectorAll("[data-page-view]").forEach((view) => {
    view.hidden = view.dataset.pageView !== page;
  });
  document.querySelectorAll("[data-page-link]").forEach((link) => {
    const active = link.dataset.pageLink === page;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const content = {
    overview: ["Overview", "YOUR ENERGY, AT A GLANCE", "Good day", "A clearer picture of what's happening with your utilities."],
    schedule: ["Outage schedule", "PLAN AHEAD", "Outage schedule", "Upcoming load-shedding for your selected area."],
    utilities: ["Utility tracker", "HOUSEHOLD METER LOG", "Utility tracker", "Record electricity and water meter readings between billing periods."],
    readiness: ["Preparedness", "BEFORE THE LIGHTS GO OUT", "Preparedness", "Keep your household power-outage essentials in one place."]
  }[page];
  $("#breadcrumb-page").textContent = content[0];
  $("#page-eyebrow").textContent = content[1];
  $("#page-title").textContent = content[2];
  $("#page-description").textContent = content[3];
  document.title = `Gridline — ${content[0]}`;
  if (updateHistory) history.pushState(null, "", `#${page}`);
  if (page === "schedule") renderScheduleViews();
  if (page === "utilities") renderUtilityTracker();
  if (page === "readiness") renderChecklist();
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-ZA", { maximumFractionDigits: 2 }).format(value);
}

function readingsFor(type) {
  return state.readings.filter((reading) => reading.type === type)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function renderUsage(type) {
  const readings = readingsFor(type);
  const unit = type === "electricity" ? "kWh" : "kL";
  const id = type === "electricity" ? "electricity" : "water";
  if (readings.length < 2) {
    $(`#${id}-usage`).textContent = readings.length ? "Add one more reading" : "Add readings to begin";
    $(`#${id}-period`).textContent = `${unit} between your last two readings`;
    return;
  }
  const previous = readings[readings.length - 2];
  const latest = readings[readings.length - 1];
  const usage = Number(latest.value) - Number(previous.value);
  $(`#${id}-usage`).textContent = usage >= 0 ? `${formatNumber(usage)} ${unit}` : "Check meter readings";
  $(`#${id}-period`).textContent = usage >= 0
    ? `${shortDateFormatter.format(new Date(`${previous.date}T12:00:00`))} to ${shortDateFormatter.format(new Date(`${latest.date}T12:00:00`))}`
    : "A meter reading decreased; check for a reset";
}

function renderUtilityTracker() {
  renderUsage("electricity");
  renderUsage("water");
  const readings = [...state.readings].sort((a, b) => b.date.localeCompare(a.date));
  $("#reading-count").textContent = `${readings.length} ${readings.length === 1 ? "reading" : "readings"}`;
  if (!readings.length) {
    $("#reading-history").innerHTML = '<p class="empty-copy">Your saved meter readings will appear here.</p>';
    return;
  }
  $("#reading-history").innerHTML = readings.slice(0, 30).map((reading) => {
    const label = reading.type === "electricity" ? "Electricity" : "Water";
    const unit = reading.type === "electricity" ? "kWh" : "kL";
    return `<div class="reading-row">
      <div><strong>${label}</strong><span>${shortDateFormatter.format(new Date(`${reading.date}T12:00:00`))}</span></div>
      <strong class="reading-amount">${formatNumber(Number(reading.value))} <small>${unit}</small></strong>
      <button class="delete-reading" type="button" data-reading-delete="${escapeHtml(reading.id)}" aria-label="Delete ${label.toLowerCase()} reading">×</button>
    </div>`;
  }).join("");
}

function addReading(event) {
  event.preventDefault();
  const type = $("#utility-type").value;
  const date = $("#reading-date").value;
  const value = Number($("#reading-value").value);
  if (!date || !Number.isFinite(value) || value < 0) {
    showError("Enter a valid reading date and a non-negative meter value.");
    return;
  }

  const otherDates = readingsFor(type).filter((reading) => reading.date !== date);
  const earlier = otherDates.filter((reading) => reading.date < date).pop();
  const later = otherDates.find((reading) => reading.date > date);
  if ((earlier && value < Number(earlier.value)) || (later && value > Number(later.value))) {
    showError("This reading conflicts with the meter readings already saved for nearby dates.");
    return;
  }

  state.readings = state.readings.filter((reading) => !(reading.type === type && reading.date === date));
  state.readings.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, type, date, value });
  const saved = persistLocal("gridline-readings", state.readings);
  $("#reading-value").value = "";
  renderUtilityTracker();
  if (saved) showMessage("Meter reading saved in this browser.", "success");
}

function renderChecklist() {
  $("#checklist-items").innerHTML = checklist.map(([id, label]) => {
    const checked = Boolean(state.checks[id]);
    return `<label class="checklist-item${checked ? " checked" : ""}">
      <input type="checkbox" data-check-id="${id}" ${checked ? "checked" : ""}>
      <span class="checkmark" aria-hidden="true">✓</span><span class="checklist-copy">${label}</span>
    </label>`;
  }).join("");
  const complete = checklist.filter(([id]) => state.checks[id]).length;
  $("#checklist-progress").textContent = `${complete} of ${checklist.length} ready`;
}

function saveAreaSelection(button) {
  state.areaId = button.dataset.id;
  state.areaName = button.dataset.name;
  try {
    localStorage.setItem("gridline-area-id", state.areaId);
    localStorage.setItem("gridline-area-name", state.areaName);
  } catch (error) {
    showError(`Could not save your selected area: ${error.message}`);
  }
  $("#search-results").innerHTML = "";
  $("#area-search").value = "";
  refreshDashboard();
}

readLocalState();
showPage(location.hash.slice(1) || "overview", false);
renderUtilityTracker();
renderChecklist();
setScheduleState("loading", []);

document.querySelectorAll(".main-nav [data-page-link]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    showPage(link.dataset.pageLink, true);
  });
});
window.addEventListener("popstate", () => showPage(location.hash.slice(1), false));
$("#search-button").addEventListener("click", searchAreas);
$("#area-search").addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchSequence++;
  if ($("#area-search").value.trim().length < 2) {
    $("#search-results").innerHTML = "";
    return;
  }
  searchTimer = window.setTimeout(searchAreas, 350);
});
$("#area-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    window.clearTimeout(searchTimer);
    searchAreas();
  }
  if (event.key === "Escape") $("#search-results").innerHTML = "";
});
$("#search-results").addEventListener("click", (event) => {
  const button = event.target.closest("[data-id]");
  if (button) saveAreaSelection(button);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".area-control")) $("#search-results").innerHTML = "";
});
$("#refresh-button").addEventListener("click", refreshDashboard);
$("#schedule-range").addEventListener("change", renderScheduleViews);
$("#reading-form").addEventListener("submit", addReading);
$("#utility-type").addEventListener("change", () => {
  $("#reading-unit-label").textContent = $("#utility-type").value === "electricity" ? "(kWh)" : "(kL)";
});
$("#reading-history").addEventListener("click", (event) => {
  const button = event.target.closest("[data-reading-delete]");
  if (!button) return;
  state.readings = state.readings.filter((reading) => reading.id !== button.dataset.readingDelete);
  persistLocal("gridline-readings", state.readings);
  renderUtilityTracker();
  showMessage("Meter reading deleted.", "success");
});
$("#checklist-items").addEventListener("change", (event) => {
  const input = event.target.closest("[data-check-id]");
  if (!input) return;
  state.checks[input.dataset.checkId] = input.checked;
  persistLocal("gridline-checklist", state.checks);
  renderChecklist();
});

refreshDashboard();
window.setInterval(refreshDashboard, 5 * 60 * 1000);
