/**
 * Akıllı Sürü Takip ve Karar Destek Sistemi - Ön Yüz Uygulama Kontrolcüsü
 */
function herdLabel(animal) {
  return (animal.herd_group || animal.status) + (animal.herd_group && animal.status === "Besi" ? " · Besi" : "") + (animal.pregnant ? " · Gebe" : "");
}

const AppState = {
  animals: [],
  currentAnimal: null,
  statusFilter: "",
  scoreFilter: "",
  searchQuery: "",
  pendingInbreedingPayload: null,
};

const todayStr = () => new Date().toISOString().slice(0, 10);

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.style.background = isError ? "#991b1b" : "#111827";
  el.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove("show"), 3200);
}

function openModal(id) {
  document.getElementById(id).classList.add("open");
}

function closeModal(id) {
  document.getElementById(id).classList.remove("open");
}

function updateConnectionBadge(fromCache = false) {
  const pill = document.getElementById("connectionStatus");
  if (!navigator.onLine || fromCache) {
    pill.textContent = "Çevrimdışı Önbellek";
    pill.classList.add("offline");
  } else if (typeof isStaticMode === "function" && isStaticMode()) {
    pill.textContent = "GitHub Pages";
    pill.classList.remove("offline");
  } else {
    pill.textContent = "Çevrimiçi";
    pill.classList.remove("offline");
  }
}

function switchView(viewName) {
  document.body.classList.remove("pasture-fullscreen");
  document.body.classList.toggle("pasture-labels-visible", viewName === "dashboard");
  document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
  document.getElementById(`view-${viewName}`).classList.add("active");
  document.querySelector(`.nav-item[data-view="${viewName}"]`)?.classList.add("active");

  if (viewName === "dashboard") {
    loadDashboard();
    syncPastureHerd();
    window.dispatchEvent(new Event("resize"));
  }
  if (viewName === "animals") {
    showAnimalList();
    loadAnimals();
  }
  if (viewName === "milk-feed") loadMilkAndFeedScreen();
  if (viewName === "bulk") loadBulkScreen();
  if (viewName === "whatsapp") loadWhatsAppScreen();
}

function togglePastureFullscreen(force) {
  const next = typeof force === "boolean" ? force : !document.body.classList.contains("pasture-fullscreen");
  document.body.classList.toggle("pasture-fullscreen", next);
  window.dispatchEvent(new Event("resize"));
}

async function syncPastureHerd() {
  try {
    const { data } = await apiRequest("/api/animals", {}, "animals_all");
    AppState.animals = data;
    if (typeof Pasture3D !== "undefined") {
      Pasture3D.setAnimals(data);
    }
    const calfCount = data.filter((a) => (a.herd_group || a.status) === "Buzağı").length;
    const pill = document.getElementById("pastureHerdCountPill");
    if (pill) {
      pill.textContent = `${data.length} hayvan çayırda${calfCount ? ` (${calfCount} buzağı annesiyle)` : ""}`;
    }
  } catch (_) {}
}

function showPastureAnimalInfo(animal) {
  const titleEl = document.getElementById("pastureModalTitle");
  const bodyEl = document.getElementById("pastureModalBody");
  titleEl.textContent = `${animal.ear_tag}${animal.name ? " — " + animal.name : ""}`;

  const momTag = (animal.mother_ear_tag || "").toUpperCase();
  const motherObj = momTag
    ? AppState.animals.find((a) => (a.ear_tag || "").toUpperCase() === momTag)
    : null;
  const calves = AppState.animals.filter(
    (a) => (a.herd_group || a.status) === "Buzağı" && (a.mother_ear_tag || "").toUpperCase() === (animal.ear_tag || "").toUpperCase()
  );

  let familyNote = "";
  if ((animal.herd_group || animal.status) === "Buzağı" && motherObj) {
    familyNote = `<div style="margin-top:8px; padding:8px 10px; background:#f0fdfa; border-radius:10px; font-size:0.86rem; color:#115e59; font-weight:700;">Annesi ${escapeHtml(motherObj.ear_tag)}${motherObj.name ? " (" + escapeHtml(motherObj.name) + ")" : ""} ile çayırda geziyor</div>`;
  } else if (calves.length) {
    const calfNames = calves.map((c) => `${c.ear_tag}${c.name ? " (" + c.name + ")" : ""}`).join(", ");
    familyNote = `<div style="margin-top:8px; padding:8px 10px; background:#f0fdfa; border-radius:10px; font-size:0.86rem; color:#115e59; font-weight:700;">Yavrusu ile geziyor: ${escapeHtml(calfNames)}</div>`;
  }

  const photoHtml = animal.head_photo_path
    ? `<img src="${escapeHtml(animal.head_photo_path)}" alt="${escapeHtml(animal.ear_tag)}" style="width:84px; height:84px; border-radius:12px; object-fit:cover; border:1px solid var(--border); flex-shrink:0;" />`
    : `<div class="animal-thumb" style="width:76px; height:76px;">${escapeHtml((animal.ear_tag || "").slice(-4))}</div>`;

  const lockHtml = animal.active_withdrawal
    ? `<div class="alert-banner alert-red" style="margin-top:10px; margin-bottom:0;">${escapeHtml(animal.active_withdrawal.warning_text)}</div>`
    : "";

  bodyEl.innerHTML = `
    <div style="display:flex; gap:12px; align-items:center;">
      ${photoHtml}
      <div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
          <span class="badge badge-teal">${escapeHtml(herdLabel(animal))}</span>
          <span class="badge badge-${escapeHtml(animal.score_status)}">Karne: ${escapeHtml(animal.score_status)}</span>
        </div>
        <div style="font-size:0.9rem; color:var(--text); font-weight:600;">${escapeHtml(animal.breed)} · ${escapeHtml(animal.gender)} · ${escapeHtml(animal.age_label)}</div>
        <div style="font-size:0.82rem; color:var(--muted); margin-top:3px;">Anne: ${escapeHtml(animal.mother_ear_tag || "Bilinmiyor")} · Baba: ${escapeHtml(animal.father_ear_tag || "Bilinmiyor")}</div>
      </div>
    </div>
    ${familyNote}
    ${lockHtml}
    <div style="display:flex; gap:8px; margin-top:14px;">
      <button type="button" class="btn btn-primary btn-block" onclick="closeModal('pastureAnimalModal'); document.body.classList.remove('pasture-fullscreen'); openAnimalById(${animal.id});">
        4 Sekmeli Profil Kartını Aç
      </button>
    </div>
  `;
  openModal("pastureAnimalModal");
}

// =========================================================================
// EKRAN 1: AKILLI ANA EKRAN
// =========================================================================
async function loadDashboard() {
  try {
    const { data, fromCache } = await apiRequest("/api/dashboard", {}, "dashboard");
    updateConnectionBadge(fromCache);

    const kpi = data.summary_cards;
    document.getElementById("kpiTotalAnimals").textContent = kpi.total_animals;
    document.getElementById("kpiActiveMilking").textContent = kpi.active_milking;
    document.getElementById("kpiPregnantCount").textContent = kpi.pregnant_count;
    document.getElementById("kpiAvgMilk").textContent = `${kpi.today_avg_milk_liters} L`;
    document.getElementById("kpiAvgMilkSub").textContent = kpi.is_today_milk_entered
      ? "Bugünkü tank ortalaması"
      : `Son kayıt (${kpi.latest_milk_date || "-"})`;

    const emptyBanner = document.getElementById("dashboardEmptyBanner");
    if (emptyBanner) {
      emptyBanner.style.display = kpi.total_animals === 0 ? "block" : "none";
    }

    renderCriticalAlerts(data.critical_alerts);
    renderDashboardTasks(data.tasks_due);
  } catch (err) {
    showToast(err.message || "Özet verileri yüklenemedi.", true);
  }
}

function renderCriticalAlerts(alerts) {
  const container = document.getElementById("criticalAlertsBand");
  const blocks = [];

  (alerts.active_withdrawals || []).forEach((w) => {
    blocks.push(`
      <div class="alert-banner alert-red" style="cursor:pointer;" onclick="openAnimalById(${w.animal_id})">
        <strong>SÜT ARINMA KİLİDİ (${escapeHtml(w.ear_tag)} ${w.animal_name ? "- " + escapeHtml(w.animal_name) : ""}):</strong>
        ${escapeHtml(w.warning_text)}
        <div style="font-size:0.8rem; margin-top:4px; opacity:0.9;">Tedavi: ${escapeHtml(w.treatment_name)} · Bitiş: ${escapeHtml(w.withdrawal_end_date)} (Kartı açmak için dokunun)</div>
      </div>
    `);
  });

  if (alerts.milk_anomaly && alerts.milk_anomaly.has_anomaly) {
    blocks.push(`
      <div class="alert-banner alert-orange" style="cursor:pointer;" onclick="switchView('milk-feed')">
        <strong>TANK SÜTÜ "SESSİZ KAYIP" UYARISI:</strong>
        ${escapeHtml(alerts.milk_anomaly.message)}
      </div>
    `);
  }

  (alerts.low_stock_feeds || []).forEach((f) => {
    blocks.push(`
      <div class="alert-banner alert-orange" style="cursor:pointer;" onclick="switchView('milk-feed')">
        <strong>YEM STOK UYARISI (${escapeHtml(f.feed_name)}):</strong>
        Tahmini <strong>${f.estimated_days_left} gün</strong> yetecek stok (${f.current_stock_kg} kg) kaldı. Sipariş planlayın.
      </div>
    `);
  });

  if (!blocks.length) {
    blocks.push(`
      <div class="alert-banner alert-green">
        Sürüde aktif arınma kilidi, süt düşüş anomalisi veya kritik yem eksikliği bulunmuyor.
      </div>
    `);
  }
  container.innerHTML = blocks.join("");
}

function renderDashboardTasks(tasks) {
  const listEl = document.getElementById("todayTasksList");
  document.getElementById("tasksDueCount").textContent = `${tasks.length} görev`;

  if (!tasks.length) {
    listEl.innerHTML = `<p style="color:var(--muted); margin:0;">Bugün ve önümüzdeki 3 gün için bekleyen görev yok.</p>`;
    return;
  }

  listEl.innerHTML = tasks
    .map((t) => {
      let badgeText = "Bugün";
      let badgeCls = "badge-teal";
      if (t.days_offset < 0) {
        badgeText = `${Math.abs(t.days_offset)} gün gecikmiş`;
        badgeCls = "badge-red";
      } else if (t.days_offset > 0) {
        badgeText = `${t.days_offset} gün sonra`;
        badgeCls = "badge-yellow";
      }

      return `
        <div class="task-item ${escapeHtml(t.urgency)}">
          <div style="cursor:pointer; flex:1;" onclick="openAnimalById(${t.animal_id})">
            <div style="font-weight:800;">${escapeHtml(t.task_type)}</div>
            <div style="font-size:0.86rem; color:var(--muted);">
              <strong>${escapeHtml(t.animal_ear_tag)}</strong> ${t.animal_name ? "(" + escapeHtml(t.animal_name) + ")" : ""} · Tarih: ${escapeHtml(t.due_date)}
            </div>
            <span class="badge ${badgeCls}" style="margin-top:4px;">${badgeText}</span>
          </div>
          <button class="btn btn-success btn-sm" type="button" onclick="completeTask(${t.id})">
            Tamamlandı
          </button>
        </div>
      `;
    })
    .join("");
}

async function completeTask(taskId) {
  try {
    await apiRequest(`/api/tasks/${taskId}/toggle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_completed: true }),
    });
    showToast("Görev tamamlandı olarak işaretlendi.");
    loadDashboard();
    if (AppState.currentAnimal) {
      openAnimalById(AppState.currentAnimal.id, false);
    }
  } catch (err) {
    showToast(err.message || "Görev güncellenemedi.", true);
  }
}

async function handleQuickSearch(val) {
  const box = document.getElementById("quickSearchResults");
  const q = val.trim();
  if (!q) {
    box.style.display = "none";
    box.innerHTML = "";
    return;
  }
  try {
    const { data } = await apiRequest(`/api/animals?q=${encodeURIComponent(q)}`, {}, `search_${q}`);
    box.style.display = "block";
    if (!data.length) {
      box.innerHTML = `<div style="color:var(--muted);">"${escapeHtml(q)}" ile eşleşen hayvan bulunamadı.</div>`;
      return;
    }
    box.innerHTML = data
      .slice(0, 6)
      .map(
        (a) => `
        <div class="task-item" style="cursor:pointer;" onclick="openAnimalById(${a.id})">
          <div>
            <strong>${escapeHtml(a.ear_tag)}</strong> ${a.name ? "— " + escapeHtml(a.name) : ""}
            <div style="font-size:0.82rem; color:var(--muted);">${escapeHtml(a.breed)} · ${escapeHtml(herdLabel(a))} · ${escapeHtml(a.age_label)}</div>
          </div>
          <span class="badge badge-${escapeHtml(a.score_status)}">${escapeHtml(a.score_status)}</span>
        </div>
      `
      )
      .join("");
  } catch (_) {}
}

// =========================================================================
// EKRAN 2: HAYVANLAR VE 4 SEKMELİ PROFİL KARTI
// =========================================================================
async function loadAnimals() {
  const params = new URLSearchParams();
  if (AppState.searchQuery) params.set("q", AppState.searchQuery);
  if (AppState.statusFilter) params.set("status", AppState.statusFilter);
  if (AppState.scoreFilter) params.set("score", AppState.scoreFilter);

  const qs = params.toString();
  const url = "/api/animals" + (qs ? `?${qs}` : "");
  try {
    const { data, fromCache } = await apiRequest(url, {}, `animals_${qs || "all"}`);
    updateConnectionBadge(fromCache);
    AppState.animals = data;
    if (!qs && typeof Pasture3D !== "undefined") {
      Pasture3D.setAnimals(data);
    }
    renderAnimalsGrid(data);
  } catch (err) {
    showToast(err.message || "Hayvan listesi yüklenemedi.", true);
  }
}

async function renderAnimalsGrid(animals) {
  const grid = document.getElementById("animalsGrid");
  if (!animals.length) {
    grid.innerHTML = `<div class="card">Kriterlere uygun hayvan bulunamadı.</div>`;
    return;
  }

  const cards = await Promise.all(
    animals.map(async (a) => {
      const thumbSrc = a.head_photo_path
        ? await ImageUtils.getPhotoSrc(a.head_photo_path)
        : a.side_photo_path
        ? await ImageUtils.getPhotoSrc(a.side_photo_path)
        : "";
      const lockBadge = a.active_withdrawal
        ? `<div style="color:var(--red); font-size:0.78rem; font-weight:800; margin-top:4px;">ARINMA KİLİDİ (${a.active_withdrawal.remaining_days} gün)</div>`
        : "";
      return `
        <button type="button" class="animal-card ${a.active_withdrawal ? "has-lock" : ""}" onclick="openAnimalById(${a.id})">
          ${
            thumbSrc
              ? `<img class="animal-thumb" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(a.ear_tag)}" />`
              : `<div class="animal-thumb">${escapeHtml((a.ear_tag || "").slice(-4))}</div>`
          }
          <div style="flex:1; min-width:0;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <strong style="font-size:1rem;">${escapeHtml(a.ear_tag)}</strong>
              <span class="badge badge-${escapeHtml(a.score_status)}">${escapeHtml(a.score_status)}</span>
            </div>
            <div style="font-size:0.88rem; color:var(--text); font-weight:600;">
              ${a.name ? escapeHtml(a.name) + " · " : ""}${escapeHtml(a.breed)}
            </div>
            <div style="font-size:0.8rem; color:var(--muted);">
              ${escapeHtml(herdLabel(a))} · ${escapeHtml(a.age_label)}
            </div>
            ${lockBadge}
          </div>
        </button>
      `;
    })
  );
  grid.innerHTML = cards.join("");
}

function showAnimalList() {
  document.getElementById("animalsListContainer").style.display = "block";
  document.getElementById("animalProfileContainer").style.display = "none";
}

async function openAnimalById(animalId, switchToTabView = true) {
  if (switchToTabView) {
    document.body.classList.remove("pasture-fullscreen", "pasture-labels-visible");
    document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    document.getElementById("view-animals").classList.add("active");
    document.querySelector('.nav-item[data-view="animals"]')?.classList.add("active");
  }

  try {
    const { data: animal, fromCache } = await apiRequest(
      `/api/animals/${animalId}`,
      {},
      `animal_${animalId}`
    );
    updateConnectionBadge(fromCache);
    AppState.currentAnimal = animal;
    document.getElementById("animalsListContainer").style.display = "none";
    document.getElementById("animalProfileContainer").style.display = "block";
    await renderAnimalProfile(animal);
  } catch (err) {
    showToast(err.message || "Hayvan profili açılamadı.", true);
  }
}

async function renderAnimalProfile(animal) {
  document.getElementById("profEarTag").textContent = animal.ear_tag;
  document.getElementById("profName").textContent = animal.name ? `(${animal.name})` : "";
  document.getElementById("profStatusBadge").textContent = herdLabel(animal);

  const scoreBadge = document.getElementById("profScoreBadge");
  scoreBadge.className = `badge badge-${animal.score_status}`;
  const scoreLabel =
    animal.score_status === "Yeşil"
      ? "Yeşil (Verimli)"
      : animal.score_status === "Sarı"
      ? "Sarı (İzlenmeli)"
      : "Kırmızı (İnceleme Gerekli)";
  scoreBadge.textContent = `Karne: ${scoreLabel}`;

  document.getElementById("profBreedAge").textContent = `${animal.breed} · ${animal.gender} · ${animal.age_label}`;
  document.getElementById("profPedigreeSummary").textContent =
    `Anne: ${animal.mother_ear_tag || "Bilinmiyor"}  |  Baba / Tohum: ${animal.father_ear_tag || "Bilinmiyor"}`;

  // WhatsApp & Veteriner Raporu
  const vetBtn = document.getElementById("vetPrintBtn");
  if (typeof isStaticMode === "function" && isStaticMode()) {
    vetBtn.removeAttribute("href");
    vetBtn.onclick = (ev) => {
      ev.preventDefault();
      StaticBackend.openPrintableVetReport(animal);
    };
  } else {
    const farmParam = encodeURIComponent((typeof getActiveFarmCode === "function" && getActiveFarmCode()) || "DEMO");
    vetBtn.href = `/animals/${animal.id}/vet-report?farm=${farmParam}`;
    vetBtn.onclick = null;
  }
  const waLines = [
    `Veteriner Hayvan Özeti`,
    `Küpe: ${animal.ear_tag} (${animal.name || "-"})`,
    `Irk/Yaş: ${animal.breed} / ${animal.age_label}`,
    `Durum: ${herdLabel(animal)} | Karne: ${animal.score_status}`,
  ];
  if (animal.active_withdrawal) {
    waLines.push(`UYARI: ${animal.active_withdrawal.warning_text}`);
  }
  document.getElementById("vetWhatsappBtn").href =
    `https://wa.me/?text=${encodeURIComponent(waLines.join("\n"))}`;

  // Aktif arınma kilidi bandı
  const lockBanner = document.getElementById("profileWithdrawalBanner");
  lockBanner.innerHTML = animal.active_withdrawal
    ? `<div class="alert-banner alert-red">
         ${escapeHtml(animal.active_withdrawal.warning_text)}
         <div style="font-size:0.82rem; margin-top:4px;">İlaç: ${escapeHtml(animal.active_withdrawal.treatment_name)} · Bitiş: ${escapeHtml(animal.active_withdrawal.withdrawal_end_date)}</div>
       </div>`
    : "";

  // Baş/Alın & Yan Profil Fotoğrafları
  const renderPhotoBox = async (boxId, path, label) => {
    const box = document.getElementById(boxId);
    if (path) {
      const src = await ImageUtils.getPhotoSrc(path);
      box.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(label)}" /><div class="photo-caption">${escapeHtml(label)}</div>`;
      box.onclick = () => showLightbox(label, `<img src="${escapeHtml(src)}" style="max-width:100%; border-radius:12px;" />`);
    } else {
      box.innerHTML = `<span style="font-size:0.75rem; color:var(--muted); text-align:center; padding:6px;">${escapeHtml(label)} Yok</span><div class="photo-caption">${escapeHtml(label)}</div>`;
      box.onclick = null;
    }
  };
  await renderPhotoBox("profHeadPhotoBox", animal.head_photo_path, "Baş / Alın");
  await renderPhotoBox("profSidePhotoBox", animal.side_photo_path, "Yan Profil");

  // QR Kod SVG
  const farmParam = encodeURIComponent((typeof getActiveFarmCode === "function" && getActiveFarmCode()) || "DEMO");
  const qrUrl =
    typeof isStaticMode === "function" && isStaticMode()
      ? StaticBackend.buildQrDataUri(animal.qr_code_data)
      : `/api/animals/${animal.id}/qr.svg?farm=${farmParam}`;
  document.getElementById("profQrImg").src = qrUrl;
  document.getElementById("profQrBox").onclick = () =>
    showLightbox(
      `QR Kod — ${animal.ear_tag}`,
      `<img src="${qrUrl}" style="width:240px; height:240px;" /><p style="font-weight:700; margin-top:8px;">${escapeHtml(animal.qr_code_data)}</p>`
    );

  // Sekme 1 Formunu Doldur
  const editForm = document.getElementById("editAnimalForm");
  editForm.ear_tag.value = animal.ear_tag || "";
  editForm.name.value = animal.name || "";
  editForm.breed.value = animal.breed || "Holstein";
  editForm.status.value = animal.status || "Sağmal";
  editForm.gender.value = animal.gender || "Dişi";
  editForm.birth_date.value = animal.birth_date || "";
  editForm.mother_ear_tag.value = animal.mother_ear_tag || "";
  editForm.father_ear_tag.value = animal.father_ear_tag || "";

  // Sekme 2: Üreme & Görev Çizelgesi
  const timelineEl = document.getElementById("profileTasksTimeline");
  const tasks = animal.automated_tasks || [];
  timelineEl.innerHTML = tasks.length
    ? tasks
        .map(
          (t) => `
        <div class="task-item" style="${t.is_completed ? "opacity:0.6;" : ""}">
          <div>
            <strong>${escapeHtml(t.task_type)}</strong>
            <div style="font-size:0.84rem; color:var(--muted);">Hedef Tarih: ${escapeHtml(t.due_date)}</div>
          </div>
          <button class="btn ${t.is_completed ? "btn-secondary" : "btn-success"} btn-sm" type="button" onclick="toggleProfileTask(${t.id}, ${!t.is_completed})">
            ${t.is_completed ? "Tamamlandı" : "Tamamla"}
          </button>
        </div>`
        )
        .join("")
    : `<p style="color:var(--muted);">Henüz otomatik takvim görevi yok.</p>`;

  const reproEl = document.getElementById("profileReproHistory");
  const events = animal.reproduction_events || [];
  reproEl.innerHTML = events.length
    ? events
        .map(
          (e) => `
        <div class="task-item">
          <div>
            <strong>${escapeHtml(e.event_type)}</strong> · <span>${escapeHtml(e.event_date)}</span>
            <div style="font-size:0.84rem; color:var(--muted);">
              ${e.bull_code ? "Boğa: " + escapeHtml(e.bull_code) + " · " : ""}
              ${e.event_type === "Tohumlama" ? `${e.insemination_count}. Tohumlama · ` : ""}
              Sonuç: <strong>${escapeHtml(e.result)}</strong>
            </div>
            ${e.notes ? `<div style="font-size:0.8rem; color:var(--muted);">${escapeHtml(e.notes)}</div>` : ""}
          </div>
        </div>`
        )
        .join("")
    : `<p style="color:var(--muted);">Üreme kaydı bulunmuyor.</p>`;

  // Sekme 3: Süt & Verim
  const indivMilk = animal.milk_records || [];
  document.getElementById("profileMilkHistory").innerHTML = indivMilk.length
    ? indivMilk
        .map(
          (m) => `
        <div class="task-item">
          <div><strong>${escapeHtml(m.record_date)}</strong> · Sabah ${m.morning_liters} L + Akşam ${m.evening_liters} L</div>
          <strong>${m.total_liters} L</strong>
        </div>`
        )
        .join("")
    : `<p style="color:var(--muted);">Bireysel süt ölçümü girilmemiş (sürü tank ortalaması: ${animal.herd_avg_milk || 0} L).</p>`;

  // Sekme 4: Sağlık & Lezyon Galerisi
  const healthList = animal.health_records || [];
  const lesions = healthList.filter((h) => h.lesion_photo_path);
  const galleryEl = document.getElementById("lesionGallery");
  const galleryCard = galleryEl?.closest(".card");
  if (lesions.length) {
    if (galleryCard) galleryCard.style.display = "block";
    const items = await Promise.all(
      lesions.map(async (h) => {
        const src = await ImageUtils.getPhotoSrc(h.lesion_photo_path);
        return `
          <div class="lesion-item" onclick="showLightbox('${escapeHtml(h.treatment_name)} (${escapeHtml(h.treatment_date)})', '<img src=&quot;${escapeHtml(src)}&quot; style=&quot;max-width:100%; border-radius:10px;&quot; />')">
            <img src="${escapeHtml(src)}" alt="${escapeHtml(h.treatment_name)}" />
            <div style="padding:6px 8px; font-size:0.78rem;">
              <strong>${escapeHtml(h.treatment_date)}</strong><br/>
              ${escapeHtml(h.treatment_name)}
            </div>
          </div>
        `;
      })
    );
    galleryEl.innerHTML = items.join("");
  } else if (galleryCard) {
    galleryCard.style.display = "none";
  }

  document.getElementById("profileHealthHistory").innerHTML = healthList.length
    ? healthList
        .map(
          (h) => `
        <div class="task-item" style="${h.is_withdrawal_active ? "border-left:5px solid var(--red);" : ""}">
          <div>
            <strong>${escapeHtml(h.record_type)}: ${escapeHtml(h.treatment_name)}</strong>
            <div style="font-size:0.84rem; color:var(--muted);">Tarih: ${escapeHtml(h.treatment_date)} · Arınma: ${h.withdrawal_days} gün ${h.withdrawal_end_date ? `(Bitiş: ${escapeHtml(h.withdrawal_end_date)})` : ""}</div>
            ${h.is_withdrawal_active ? `<span class="badge badge-red" style="margin-top:4px;">Tank Kilidi Aktif (${h.remaining_withdrawal_days} gün)</span>` : ""}
            ${h.notes ? `<div style="font-size:0.8rem; color:var(--muted); margin-top:2px;">${escapeHtml(h.notes)}</div>` : ""}
          </div>
        </div>`
        )
        .join("")
    : `<p style="color:var(--muted);">Sağlık kaydı bulunmuyor.</p>`;
}

function showLightbox(title, html) {
  document.getElementById("lightboxTitle").textContent = title;
  document.getElementById("lightboxContent").innerHTML = html;
  openModal("lightboxModal");
}

async function toggleProfileTask(taskId, isCompleted) {
  try {
    await apiRequest(`/api/tasks/${taskId}/toggle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_completed: isCompleted }),
    });
    showToast("Görev durumu güncellendi.");
    openAnimalById(AppState.currentAnimal.id, false);
  } catch (err) {
    showToast(err.message, true);
  }
}

// =========================================================================
// EKRAN 3: GÜNLÜK SÜT & YEM GİRİŞİ
// =========================================================================
async function loadMilkAndFeedScreen() {
  try {
    const [{ data: dash }, { data: milkData }, { data: feedData }] = await Promise.all([
      apiRequest("/api/dashboard", {}, "dashboard"),
      apiRequest("/api/milk?scope=S%C3%BCr%C3%BC+Tank+Toplam%C4%B1&days=14", {}, "milk_tank_14d"),
      apiRequest("/api/feeds", {}, "feeds"),
    ]);

    const activeCountInput = document.getElementById("tankActiveCount");
    if (activeCountInput) {
      activeCountInput.value = dash.summary_cards.active_milking || 1;
    }
    updateTankLivePreview();

    const anomEl = document.getElementById("milkScreenAnomaly");
    anomEl.innerHTML =
      milkData.anomaly && milkData.anomaly.has_anomaly
        ? `<div class="alert-banner alert-orange"><strong>SESSİZ KAYIP ANOMALİSİ:</strong> ${escapeHtml(milkData.anomaly.message)}</div>`
        : "";

    renderRecentMilkList(milkData.records || []);
    renderProfitability(feedData.profitability);
    renderFeedsList(feedData.feeds || []);
  } catch (err) {
    showToast(err.message || "Süt ve yem verileri alınamadı.", true);
  }
}

function renderRecentMilkList(records) {
  const el = document.getElementById("recentMilkRecordsList");
  if (!el) return;
  const recent = [...records].reverse().slice(0, 5);
  if (!recent.length) {
    el.innerHTML = `<p style="color:var(--muted); margin:0;">Henüz süt kaydı girilmedi.</p>`;
    return;
  }
  el.innerHTML = recent
    .map(
      (r) => `
      <div class="task-item" style="padding:8px 10px;">
        <div>
          <strong>${escapeHtml(r.record_date)}</strong>
          <span style="color:var(--muted); font-size:0.84rem;"> · Sabah ${r.morning_liters} L + Akşam ${r.evening_liters} L</span>
        </div>
        <div style="text-align:right;">
          <strong>${r.total_liters} L</strong>
          <div style="font-size:0.76rem; color:var(--muted);">${r.avg_per_animal} L / inek</div>
        </div>
      </div>`
    )
    .join("");
}

function updateTankLivePreview() {
  const m = parseFloat(document.getElementById("tankMorning").value || "0");
  const e = parseFloat(document.getElementById("tankEvening").value || "0");
  const cnt = parseInt(document.getElementById("tankActiveCount").value || "0", 10);
  const tot = m + e;
  const avg = cnt > 0 ? (tot / cnt).toFixed(2) : "0.00";
  document.getElementById("tankLivePreview").textContent = `${tot.toFixed(1)} L (${avg} L / hayvan)`;
}

function renderProfitability(p) {
  if (!p) return;
  document.getElementById("milkPriceInput").value = p.milk_price_per_liter;
  const marginPositive = p.daily_gross_margin_tl >= 0;
  document.getElementById("profitabilitySummary").innerHTML = `
    <div class="kpi-grid" style="grid-template-columns:repeat(3, 1fr); margin-bottom:0;">
      <div class="kpi-card" style="padding:10px;">
        <div class="kpi-label">Günlük Süt Geliri</div>
        <div class="kpi-value" style="font-size:1.3rem;">${p.daily_milk_revenue_tl.toLocaleString("tr-TR")} TL</div>
        <div class="kpi-sub">${p.latest_tank_liters} L × ${p.milk_price_per_liter} TL</div>
      </div>
      <div class="kpi-card" style="padding:10px;">
        <div class="kpi-label">Günlük Yem Gideri</div>
        <div class="kpi-value" style="font-size:1.3rem; color:var(--orange);">${p.daily_feed_cost_tl.toLocaleString("tr-TR")} TL</div>
        <div class="kpi-sub">Toplam rasyon maliyeti</div>
      </div>
      <div class="kpi-card" style="padding:10px;">
        <div class="kpi-label">Günlük Brüt Marj</div>
        <div class="kpi-value" style="font-size:1.3rem; color:${marginPositive ? "var(--green)" : "var(--red)"};">
          ${p.daily_gross_margin_tl.toLocaleString("tr-TR")} TL
        </div>
        <div class="kpi-sub">Marj: %${p.gross_margin_pct}</div>
      </div>
    </div>
  `;
}

function bagLabel(kg, weight) {
  return weight ? " (≈ " + (kg / weight).toLocaleString("tr-TR", {maximumFractionDigits: 2}) + " çuval)" : "";
}

function feedAmounts(raw) {
  const values = { ...raw };
  for (const [field, unit] of [["current_stock_kg", "stock_unit"], ["daily_consumption_kg", "daily_unit"], ["unit_price_per_kg", "price_unit"]]) {
    if (raw[unit] === "çuval") {
      if (!(Number(raw.bag_kg) > 0)) throw new Error("Bir çuvalın kaç kilo olduğunu gir.");
      values[field] = unit === "price_unit" ? raw[field] / raw.bag_kg : raw[field] * raw.bag_kg;
    }
    delete values[unit];
  }
  return values;
}

function renderFeedsList(feeds) {
  const el = document.getElementById("feedInventoryList");
  if (!feeds.length) {
    el.innerHTML = `<p style="color:var(--muted);">Kayıtlı yem stoku yok.</p>`;
    return;
  }
  el.innerHTML = feeds
    .map((f) => {
      const pct = Math.min(100, Math.round((f.estimated_days_left / 30) * 100));
      const color = f.is_low_stock ? "#dc2626" : f.estimated_days_left <= 10 ? "#d97706" : "#16a34a";
      return `
        <div class="card" style="margin-bottom:10px; background:var(--surface-alt); ${f.is_low_stock ? "border:2px solid var(--red);" : ""}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div>
              <strong style="font-size:1rem;">${escapeHtml(f.feed_name)}</strong>
              ${f.is_low_stock ? `<span class="badge badge-red">Sipariş Zamanı!</span>` : ""}
            </div>
            <strong>${f.estimated_days_left >= 900 ? "∞" : f.estimated_days_left + " gün"} kaldı</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%; background:${color};"></div>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:0.84rem; color:var(--muted); flex-wrap:wrap; gap:6px;">
            <span>Stok: <strong>${f.current_stock_kg} kg${bagLabel(f.current_stock_kg, f.bag_kg)}</strong> · Günlük: ${f.daily_consumption_kg} kg${bagLabel(f.daily_consumption_kg, f.bag_kg)}</span>
            <span>Birim: ${f.unit_price_per_kg} TL/kg · Günlük Gider: <strong>${f.daily_cost_tl} TL</strong></span>
          </div>
          <div style="display:flex; flex-wrap:wrap; align-items:end; gap:8px; margin-top:10px;">
            <label style="flex:1 1 100px">Kalan stok<input type="number" step="any" min="0" class="input" id="feedStockInput_${f.id}" value="${f.current_stock_kg}" /></label>
            <select aria-label="Stok birimi" class="select" style="width:auto" id="feedUnit_${f.id}" onchange="document.getElementById('feedStockInput_${f.id}').value=''"><option>kg</option><option>çuval</option></select>
            <label style="flex:1 1 120px">1 çuval (kg)<input class="input" id="bagWeight_${f.id}" type="number" step="any" min="0.01" value="${f.bag_kg || ''}" /></label>
            <button type="button" class="btn btn-outline btn-sm" onclick="quickUpdateFeedStock(${f.id})">Stok Güncelle</button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function quickUpdateFeedStock(feedId) {
  const val = document.getElementById(`feedStockInput_${feedId}`).valueAsNumber;
  const weight = document.getElementById(`bagWeight_${feedId}`);
  if (!(val >= 0) || !weight.checkValidity()) return showToast("Stok ve çuval kilosunu kontrol et.");
  try {
    await apiRequest(`/api/feeds/${feedId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(feedAmounts({ current_stock_kg: val, bag_kg: weight.value, stock_unit: document.getElementById(`feedUnit_${feedId}`).value })),
    });
    showToast("Yem stoku güncellendi.");
    loadMilkAndFeedScreen();
  } catch (err) {
    showToast(err.message, true);
  }
}

// =========================================================================
// EKRAN 4: TOPLU İŞLEM MODU
// =========================================================================
async function loadBulkScreen() {
  const status = document.getElementById("bulkTargetStatus").value;
  const qs = status && status !== "Tümü" ? `?status=${encodeURIComponent(status)}` : "";
  try {
    const { data } = await apiRequest(`/api/animals${qs}`, {}, `bulk_${status}`);
    const listEl = document.getElementById("bulkAnimalsChecklist");
    if (!data.length) {
      listEl.innerHTML = `<div style="padding:8px; color:var(--muted);">Bu statüde hayvan yok.</div>`;
      updateBulkSelectedCount();
      return;
    }
    listEl.innerHTML = data
      .map(
        (a) => `
      <label style="display:flex; align-items:center; gap:10px; padding:8px; border-bottom:1px solid var(--border); cursor:pointer;">
        <input type="checkbox" class="bulk-animal-chk" value="${a.id}" checked style="width:22px; height:22px;" onchange="updateBulkSelectedCount()" />
        <span><strong>${escapeHtml(a.ear_tag)}</strong> ${a.name ? "- " + escapeHtml(a.name) : ""} (${escapeHtml(herdLabel(a))})</span>
      </label>
    `
      )
      .join("");
    updateBulkSelectedCount();
  } catch (err) {
    showToast(err.message, true);
  }
}

function updateBulkSelectedCount() {
  const checked = document.querySelectorAll(".bulk-animal-chk:checked").length;
  document.getElementById("bulkSelectedCount").textContent = checked;
}

// =========================================================================
// OLAY DİNLEYİCİLERİ VE BAŞLATMA
// =========================================================================
document.addEventListener("DOMContentLoaded", () => {
  // Tarih alanlarına bugünü ata
  ["reproEventDate", "indivMilkDate", "healthDate", "tankMilkDate", "bulkDate", "newAnimalBirthDate"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = todayStr();
  });

  // Service Worker kaydı ve güncelleme kontrolü
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  }
  window.addEventListener("online", () => {
    updateConnectionBadge(false);
    loadDashboard();
  });
  window.addEventListener("offline", () => updateConnectionBadge(true));

  // Alt gezinme
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // Hızlı arama
  let searchTimer = null;
  document.getElementById("quickSearchInput").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => handleQuickSearch(e.target.value), 180);
  });

  // QR Modal
  document.getElementById("openQrScannerBtn").addEventListener("click", () => {
    openModal("qrModal");
    QRScanner.start(
      document.getElementById("qrVideo"),
      document.getElementById("qrStatusText"),
      async (rawCode) => {
        closeModal("qrModal");
        await resolveQrAndOpen(rawCode);
      }
    );
  });
  document.getElementById("closeQrModalBtn").addEventListener("click", () => {
    QRScanner.stop();
    closeModal("qrModal");
  });
  document.getElementById("qrManualResolveBtn").addEventListener("click", async () => {
    const code = document.getElementById("qrManualInput").value.trim();
    if (!code) return;
    QRScanner.stop();
    closeModal("qrModal");
    await resolveQrAndOpen(code);
  });

  // Hayvanlar listesi filtreleri
  document.getElementById("animalListSearch").addEventListener("input", (e) => {
    AppState.searchQuery = e.target.value;
    loadAnimals();
  });
  document.querySelectorAll("#statusFilterPills .pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#statusFilterPills .pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      AppState.statusFilter = pill.dataset.status;
      loadAnimals();
    });
  });
  document.querySelectorAll("#scoreFilterPills .pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#scoreFilterPills .pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      AppState.scoreFilter = pill.dataset.score;
      loadAnimals();
    });
  });

  // Profil sekmeleri
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  document.getElementById("backToAnimalsBtn").addEventListener("click", () => {
    AppState.currentAnimal = null;
    showAnimalList();
    loadAnimals();
  });

  // Yeni hayvan modalı & fotoğraf sıkıştırmalı kayıt
  document.getElementById("openNewAnimalModalBtn").addEventListener("click", () => openModal("newAnimalModal"));
  document.getElementById("newAnimalForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    try {
      const headFile = document.getElementById("newHeadPhoto").files[0];
      const sideFile = document.getElementById("newSidePhoto").files[0];
      if (headFile) {
        const comp = await ImageUtils.compressImage(headFile);
        fd.append("head_photo", comp.file);
      }
      if (sideFile) {
        const comp = await ImageUtils.compressImage(sideFile);
        fd.append("side_photo", comp.file);
      }
      const { data } = await apiRequest("/api/animals", { method: "POST", body: fd });
      closeModal("newAnimalModal");
      form.reset();
      document.getElementById("newAnimalBirthDate").value = todayStr();
      showToast(`${data.ear_tag} sürüye eklendi.`);
      loadAnimals();
      syncPastureHerd();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Profil fotoğraf güncelleme (<=800px WebP + thumb önbellek)
  document.getElementById("savePhotosBtn").addEventListener("click", async () => {
    if (!AppState.currentAnimal) return;
    const headFile = document.getElementById("uploadHeadPhoto").files[0];
    const sideFile = document.getElementById("uploadSidePhoto").files[0];
    if (!headFile && !sideFile) {
      showToast("Lütfen en az bir fotoğraf seçin.", true);
      return;
    }
    try {
      const fd = new FormData();
      let headThumb = null;
      let sideThumb = null;
      if (headFile) {
        const comp = await ImageUtils.compressImage(headFile);
        fd.append("head_photo", comp.file);
        headThumb = comp.thumbDataUrl;
      }
      if (sideFile) {
        const comp = await ImageUtils.compressImage(sideFile);
        fd.append("side_photo", comp.file);
        sideThumb = comp.thumbDataUrl;
      }
      const { data } = await apiRequest(`/api/animals/${AppState.currentAnimal.id}/photos`, {
        method: "POST",
        body: fd,
      });
      if (headThumb && data.head_photo_path) await ImageUtils.cachePhotoThumb(data.head_photo_path, headThumb);
      if (sideThumb && data.side_photo_path) await ImageUtils.cachePhotoThumb(data.side_photo_path, sideThumb);
      document.getElementById("uploadHeadPhoto").value = "";
      document.getElementById("uploadSidePhoto").value = "";
      showToast("Fotoğraflar 800x800 WebP olarak sıkıştırılıp kaydedildi.");
      openAnimalById(AppState.currentAnimal.id, false);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Profil genel bilgi güncelleme
  document.getElementById("editAnimalForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!AppState.currentAnimal) return;
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      await apiRequest(`/api/animals/${AppState.currentAnimal.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      showToast("Hayvan bilgileri güncellendi.");
      openAnimalById(AppState.currentAnimal.id, false);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Üreme olay türü değişimi (Doğumda buzağı alanını aç)
  document.getElementById("reproEventType").addEventListener("change", (e) => {
    document.getElementById("calvingCalfFields").style.display =
      e.target.value === "Doğum" ? "block" : "none";
  });

  // Canlı akrabalı yetiştirme kontrolü
  let inbreedTimer = null;
  document.getElementById("reproBullCode").addEventListener("input", (e) => {
    clearTimeout(inbreedTimer);
    const hintEl = document.getElementById("inbreedingLiveHint");
    const bull = e.target.value.trim();
    if (!bull || !AppState.currentAnimal) {
      hintEl.textContent = "";
      return;
    }
    inbreedTimer = setTimeout(async () => {
      try {
        const { data } = await apiRequest("/api/reproduction/check-inbreeding", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ animal_id: AppState.currentAnimal.id, bull_code: bull }),
        });
        if (data.has_warning) {
          hintEl.style.color = "var(--red)";
          hintEl.style.fontWeight = "700";
          hintEl.textContent = data.message;
        } else {
          hintEl.style.color = "var(--green)";
          hintEl.style.fontWeight = "600";
          hintEl.textContent = "Soy kütüğü kontrolü temiz (akrabalık tespit edilmedi).";
        }
      } catch (_) {}
    }, 250);
  });

  // Üreme olayı gönderme
  document.getElementById("addReproForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!AppState.currentAnimal) return;
    const raw = Object.fromEntries(new FormData(e.target).entries());
    const payload = {
      animal_id: AppState.currentAnimal.id,
      ...raw,
      confirm_inbreeding: false,
    };
    const calfTag = document.getElementById("calfEarTag").value.trim();
    if (raw.event_type === "Doğum" && calfTag) {
      payload.calf = {
        ear_tag: calfTag,
        name: document.getElementById("calfName").value.trim(),
        gender: document.getElementById("calfGender").value,
      };
    }
    await submitReproductionPayload(payload, e.target);
  });

  document.getElementById("cancelInbreedingBtn").addEventListener("click", () => {
    AppState.pendingInbreedingPayload = null;
    closeModal("inbreedingModal");
  });
  document.getElementById("confirmInbreedingBtn").addEventListener("click", async () => {
    if (!AppState.pendingInbreedingPayload) return;
    const payload = { ...AppState.pendingInbreedingPayload, confirm_inbreeding: true };
    closeModal("inbreedingModal");
    await submitReproductionPayload(payload, document.getElementById("addReproForm"));
    AppState.pendingInbreedingPayload = null;
  });

  // Bireysel süt kaydı
  document.getElementById("addIndivMilkForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!AppState.currentAnimal) return;
    const raw = Object.fromEntries(new FormData(e.target).entries());
    try {
      await apiRequest("/api/milk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          animal_id: AppState.currentAnimal.id,
          record_scope: "Bireysel",
          ...raw,
        }),
      });
      showToast("Bireysel süt ölçümü kaydedildi.");
      openAnimalById(AppState.currentAnimal.id, false);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Sağlık & tarih damgalı lezyon fotoğrafı kaydı
  document.getElementById("addHealthForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!AppState.currentAnimal) return;
    const fd = new FormData(e.target);
    fd.append("animal_id", AppState.currentAnimal.id);
    try {
      const lesionFile = document.getElementById("lesionPhotoInput").files[0];
      let lesionThumb = null;
      if (lesionFile) {
        const comp = await ImageUtils.compressImage(lesionFile, {
          stampDate: fd.get("treatment_date"),
        });
        fd.append("lesion_photo", comp.file);
        lesionThumb = comp.thumbDataUrl;
      }
      const { data } = await apiRequest("/api/health", { method: "POST", body: fd });
      if (lesionThumb && data.record?.lesion_photo_path) {
        await ImageUtils.cachePhotoThumb(data.record.lesion_photo_path, lesionThumb);
      }
      e.target.reset();
      document.getElementById("healthDate").value = todayStr();
      showToast("Sağlık kaydı eklendi.");
      openAnimalById(AppState.currentAnimal.id, false);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Tank sütü canlı hesap ve kaydetme
  ["tankMorning", "tankEvening", "tankActiveCount"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateTankLivePreview);
  });
  document.getElementById("tankMilkForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.target).entries());
    try {
      const { data } = await apiRequest("/api/milk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ record_scope: "Sürü Tank Toplamı", ...raw }),
      });
      showToast(
        data.anomaly?.has_anomaly
          ? "Tank sütü kaydedildi — DİKKAT: Verim düşüş anomalisi algılandı!"
          : "Günlük tank sütü kaydedildi.",
        Boolean(data.anomaly?.has_anomaly)
      );
      loadMilkAndFeedScreen();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Süt fiyatı güncelleme
  document.getElementById("saveMilkPriceBtn").addEventListener("click", async () => {
    const price = parseFloat(document.getElementById("milkPriceInput").value || "0");
    try {
      await apiRequest("/api/settings/milk-price", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ milk_price_per_liter: price }),
      });
      showToast("Süt litre fiyatı güncellendi.");
      loadMilkAndFeedScreen();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Yeni yem ekleme
  document.getElementById("toggleAddFeedBtn").addEventListener("click", () => {
    const f = document.getElementById("addFeedForm");
    f.style.display = f.style.display === "none" ? "grid" : "none";
  });
  document.getElementById("addFeedForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.target).entries());
    try {
      const amounts = feedAmounts(raw);
      await apiRequest("/api/feeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(amounts),
      });
      e.target.reset();
      e.target.style.display = "none";
      showToast("Yem kalemi kaydedildi.");
      loadMilkAndFeedScreen();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Toplu işlem modu
  document.getElementById("bulkTargetStatus").addEventListener("change", loadBulkScreen);
  document.getElementById("bulkSelectAllBtn").addEventListener("click", () => {
    const chks = Array.from(document.querySelectorAll(".bulk-animal-chk"));
    const allChecked = chks.every((c) => c.checked);
    chks.forEach((c) => (c.checked = !allChecked));
    updateBulkSelectedCount();
  });
  document.getElementById("bulkHealthForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.target).entries());
    const animalIds = Array.from(document.querySelectorAll(".bulk-animal-chk:checked")).map((c) =>
      parseInt(c.value, 10)
    );
    if (!animalIds.length) {
      showToast("En az bir hayvan seçmelisiniz.", true);
      return;
    }
    try {
      const { data } = await apiRequest("/api/health/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...raw, animal_ids: animalIds }),
      });
      showToast(`${data.created_count} hayvana toplu sağlık kaydı eklendi.`);
      e.target.reset();
      document.getElementById("bulkDate").value = todayStr();
      loadBulkScreen();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Canlı 3D Sürü Çayırı & Sapanlı Sürü 2D Oyunu başlatma
  if (typeof Pasture3D !== "undefined") {
    const updateStatusMsg = (msg) => {
      const msgPill = document.getElementById("pastureStatusMsgPill");
      if (msg && msgPill) msgPill.textContent = msg;
    };
    Pasture3D.init(
      document.getElementById("pastureCanvasHost"),
      document.getElementById("pastureLabels"),
      (animal) => showPastureAnimalInfo(animal),
      updateStatusMsg
    );
  }
  initSlingshotGameUI();
  initWhatsAppUI();
  initFarmUI();

  document.getElementById("togglePastureFullscreenBtn")?.addEventListener("click", () => togglePastureFullscreen());
  document.getElementById("stageFullscreenBtn")?.addEventListener("click", () => togglePastureFullscreen(true));
  document.getElementById("exitPastureFullscreenBtn")?.addEventListener("click", () => togglePastureFullscreen(false));

  // İlk açılış: Çiftlik seçilmemişse müşteriye kendi boş çiftliğini açma veya demo inceleme modalını sun
  const savedCode = typeof getActiveFarmCode === "function" ? getActiveFarmCode() : "DEMO";
  if (!savedCode && !(typeof isStaticMode === "function" && isStaticMode())) {
    setActiveFarmCode("DEMO");
    updateFarmHeaderUI();
    openModal("farmModal");
  } else {
    updateFarmHeaderUI();
  }

  // Ana ekranı ve çayırdaki sürüyü yükle
  loadDashboard();
  syncPastureHerd();
});

function updateFarmHeaderUI() {
  const code = (typeof getActiveFarmCode === "function" && getActiveFarmCode()) || "DEMO";
  const btn = document.getElementById("farmSwitchBtn");
  if (btn) btn.textContent = `🏡 ${code}`;
  const modalCode = document.getElementById("farmModalActiveCode");
  if (modalCode) modalCode.textContent = code;
  const resetBtn = document.getElementById("resetMyFarmBtn");
  if (resetBtn) resetBtn.style.display = code !== "DEMO" ? "inline-flex" : "none";
  const hint = document.getElementById("farmTelegramLinkHint");
  if (hint) {
    hint.innerHTML =
      code === "DEMO"
        ? "Şu anda ortak <strong>Örnek (Demo)</strong> çiftliği görüntülüyorsunuz. Kendi gerçek hayvanlarınızı girmek için yukarıdan <strong>Boş Çiftlik Oluştur</strong>'a basın."
        : `Telegram grubunuza veya botunuza <code>BAGLAN ${escapeHtml(code)}</code> yazarak telefonunuzu da bu çiftliğe bağlayabilirsiniz.`;
  }
}

async function switchToFarm(code) {
  setActiveFarmCode(code);
  updateFarmHeaderUI();
  closeModal("farmModal");
  await Promise.all([loadDashboard(), syncPastureHerd()]);
  const activeTab = document.querySelector(".nav-item.active")?.dataset?.view;
  if (activeTab === "animals") {
    showAnimalList();
    loadAnimals();
  } else if (activeTab === "milk-feed") {
    loadMilkAndFeedScreen();
  } else if (activeTab === "whatsapp") {
    loadWhatsAppScreen();
  }
}

function initFarmUI() {
  document.getElementById("farmSwitchBtn")?.addEventListener("click", () => {
    updateFarmHeaderUI();
    openModal("farmModal");
  });

  document.getElementById("createNewFarmBtn")?.addEventListener("click", async () => {
    const name = document.getElementById("newFarmNameInput")?.value?.trim() || "";
    try {
      const { data } = await apiRequest("/api/farms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, load_sample: false }),
      });
      await switchToFarm(data.code);
      showToast(`Yeni boş çiftliğiniz açıldı: ${data.code}`);
    } catch (err) {
      showToast(err.message || "Çiftlik oluşturulamadı.", true);
    }
  });

  document.getElementById("joinExistingFarmBtn")?.addEventListener("click", async () => {
    const code = (document.getElementById("joinFarmCodeInput")?.value || "").trim().toUpperCase();
    if (!code) {
      showToast("Lütfen bir çiftlik kodu girin.", true);
      return;
    }
    try {
      const { data } = await apiRequest(`/api/farms/lookup/${encodeURIComponent(code)}`);
      await switchToFarm(data.code);
      showToast(`${data.code} çiftliği açıldı.`);
    } catch (err) {
      showToast(err.message || "Çiftlik kodu bulunamadı.", true);
    }
  });

  document.getElementById("switchToDemoFarmBtn")?.addEventListener("click", async () => {
    await switchToFarm("DEMO");
    showToast("Örnek Çiftlik (Demo) açıldı.");
  });

  document.getElementById("resetMyFarmBtn")?.addEventListener("click", async () => {
    if (!confirm("Bu çiftlikteki tüm deneme hayvanları ve kayıtları silip sıfırdan boş başlatmak istediğinize emin misiniz?")) return;
    try {
      await apiRequest("/api/farms/reset", { method: "POST" });
      await switchToFarm(getActiveFarmCode());
      showToast("Çiftliğiniz temizlendi; sıfırdan başlayabilirsiniz.");
    } catch (err) {
      showToast(err.message || "Sıfırlama başarısız.", true);
    }
  });

  document.getElementById("emptyAddAnimalBtn")?.addEventListener("click", () => {
    openModal("newAnimalModal");
  });

  document.getElementById("emptyLoadDemoBtn")?.addEventListener("click", async () => {
    try {
      await apiRequest("/api/farms/load-demo", { method: "POST" });
      await Promise.all([loadDashboard(), syncPastureHerd()]);
      showToast("Öğrenmek için örnek hayvanlar yüklendi!");
    } catch (err) {
      showToast(err.message || "Örnek veri yüklenemedi.", true);
    }
  });
}

async function submitReproductionPayload(payload, formEl) {
  try {
    const { data } = await apiRequest("/api/reproduction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    formEl.reset();
    document.getElementById("reproEventDate").value = todayStr();
    document.getElementById("calvingCalfFields").style.display = "none";
    document.getElementById("inbreedingLiveHint").textContent = "";
    const msg = data.created_calf
      ? `Doğum kaydedildi ve ${data.created_calf.ear_tag} buzağı kartı otomatik açıldı!`
      : `Üreme kaydı eklendi (${(data.created_tasks || []).length} otomatik görev oluşturuldu).`;
    showToast(msg);
    openAnimalById(AppState.currentAnimal.id, false);
    syncPastureHerd();
  } catch (err) {
    if (err.status === 409 && err.data?.requires_confirmation) {
      AppState.pendingInbreedingPayload = payload;
      const warn = err.data.inbreeding_warning;
      document.getElementById("inbreedingModalBody").innerHTML = `
        <p>${escapeHtml(warn.message)}</p>
        <p style="font-size:0.9rem; color:var(--muted);">Yakın kan bağı nedeniyle döl verimi düşüklüğü ve genetik kusur riski artar. Yine de devam etmek istiyor musunuz?</p>
      `;
      openModal("inbreedingModal");
      return;
    }
    showToast(err.message, true);
  }
}

async function resolveQrAndOpen(rawCode) {
  try {
    const { data } = await apiRequest(`/api/animals/by-qr/${encodeURIComponent(rawCode)}`);
    openAnimalById(data.id);
    showToast(`${data.ear_tag} profili açıldı.`);
  } catch (err) {
    showToast(err.message || "QR/Küpe bulunamadı.", true);
  }
}

// =========================================================================
// SAPANLI SÜRÜ (ANGRY BIRDS TARZI 2D FİZİK OYUNU) ARAYÜZ BAĞLANTISI
// =========================================================================
function initSlingshotGameUI() {
  if (typeof SlingshotGame === "undefined" || typeof Matter === "undefined") return;

  const overlay = document.getElementById("slingshotOverlay");
  const canvasEl = document.getElementById("slingshotCanvas");
  const muteBtn = document.getElementById("slingMuteBtn");
  const COW_ICONS = {
    holstein: "🐄",
    jersey: "⚡",
    heavy_simental: "🪨",
    montofon: "🏔️",
    triple_calves: "🐣",
  };

  const syncMuteIcon = () => {
    if (muteBtn) muteBtn.textContent = SlingshotAudio.isMuted() ? "🔇" : "🔊";
  };
  syncMuteIcon();

  const renderLevelSelect = () => {
    const prog = SlingshotGame.getProgress();
    const levels = SlingshotGame.getLevels();
    const unlocked = prog.unlockedLevel || 1;
    document.getElementById("slingTotalHighScore").textContent =
      `Toplam Rekor Puan: ${(prog.totalHighScore || 0).toLocaleString("tr-TR")}`;

    const grid = document.getElementById("slingLevelGrid");
    grid.innerHTML = levels
      .map((lvl) => {
        const isLocked = lvl.id > unlocked;
        const rec = prog.levels[lvl.id] || { stars: 0, highScore: 0 };
        const starsHtml = [1, 2, 3]
          .map((s) => `<span style="color:${s <= rec.stars ? "#facc15" : "#d1d5db"};">&#9733;</span>`)
          .join("");
        return `
          <button type="button" class="sling-level-card ${isLocked ? "locked" : ""}" data-lvl="${lvl.id}" ${isLocked ? "disabled" : ""}>
            <div style="font-weight:800; font-size:0.92rem;">${isLocked ? "🔒 " : ""}Seviye ${lvl.id}</div>
            <div style="font-size:0.75rem; color:var(--muted); margin:2px 0;">${escapeHtml(lvl.title)}</div>
            <div style="font-size:1.1rem;">${starsHtml}</div>
            <div style="font-size:0.72rem; color:var(--primary-dark); font-weight:700;">Rekor: ${rec.highScore || 0}</div>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll(".sling-level-card:not(.locked)").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lvlNum = parseInt(btn.dataset.lvl, 10);
        closeModal("slingshotLevelModal");
        closeModal("slingshotEndModal");
        SlingshotGame.loadLevel(lvlNum - 1);
      });
    });
    openModal("slingshotLevelModal");
  };

  SlingshotGame.init(canvasEl, {
    onHudUpdate: (hud) => {
      document.getElementById("slingLevelLabel").textContent = `Seviye ${hud.level.id}: ${hud.level.title}`;
      document.getElementById("slingScoreLabel").textContent = `Puan: ${hud.score}`;
      document.getElementById("slingRecordLabel").textContent = `Rekor: ${hud.levelHighScore}`;
      const icons = hud.remainingCows.map((c) => COW_ICONS[c] || "🐄").join(" ");
      document.getElementById("slingShotsLabel").textContent = `Atış (${hud.remainingCows.length}): ${icons || "-"}`;

      const hintBar = document.getElementById("slingHintBar");
      const meta = SlingshotGame.getCowMeta();
      if (hud.canUseAbility && hud.activeCowType && meta[hud.activeCowType]) {
        hintBar.textContent = `Havada Ekrana Dokun: ${meta[hud.activeCowType].name} — ${meta[hud.activeCowType].desc}`;
      } else if (hud.activeCowType && meta[hud.activeCowType]) {
        hintBar.textContent = `Sapanda: ${meta[hud.activeCowType].name} (${meta[hud.activeCowType].desc})`;
      } else {
        hintBar.textContent = hud.level.hint;
      }
    },
    onLevelEnd: (res) => {
      const titleEl = document.getElementById("slingEndTitle");
      const starsEl = document.getElementById("slingEndStars");
      const detailsEl = document.getElementById("slingEndDetails");
      const nextBtn = document.getElementById("slingEndNextBtn");
      const retryBtn = document.getElementById("slingEndRetryBtn");

      if (res.won) {
        titleEl.textContent = `Seviye ${res.level.id} Tamamlandı!`;
        starsEl.innerHTML = [1, 2, 3]
          .map(
            (s, i) =>
              `<span class="${s <= res.stars ? "star-lit" : "star-dim"}" style="animation-delay:${i * 0.16}s;">&#9733;</span>`
          )
          .join("");
        detailsEl.innerHTML = `
          <div>Toplam Puan: <strong>${res.score}</strong></div>
          ${res.unusedBonus > 0 ? `<div style="color:#15803d;">Kullanılmayan ${res.unusedCount} atış bonusu: +${res.unusedBonus}</div>` : ""}
        `;
        nextBtn.style.display = res.hasNext ? "inline-flex" : "none";
        retryBtn.textContent = "Tekrar Oyna";
      } else {
        titleEl.textContent = "Veterinerler Kaçtı!";
        starsEl.innerHTML = `<span class="star-dim">&#9733;&#9733;&#9733;</span>`;
        detailsEl.textContent = `Atış hakkınız bitti (Puan: ${res.score}). Tekrar deneyin!`;
        nextBtn.style.display = "none";
        retryBtn.textContent = "Tekrar Dene";
      }
      openModal("slingshotEndModal");
    },
  });

  const openGame = () => {
    document.body.classList.remove("pasture-fullscreen");
    overlay.classList.add("open");
    SlingshotGame.open();
  };

  document.getElementById("openSlingshotBtn")?.addEventListener("click", openGame);
  document.getElementById("fullSlingshotBtn")?.addEventListener("click", openGame);
  document.getElementById("slingExitBtn")?.addEventListener("click", () => {
    closeModal("slingshotLevelModal");
    closeModal("slingshotEndModal");
    SlingshotGame.close();
    overlay.classList.remove("open");
  });
  document.getElementById("slingRestartBtn")?.addEventListener("click", () => {
    closeModal("slingshotEndModal");
    SlingshotGame.restartLevel();
  });
  document.getElementById("slingLevelsBtn")?.addEventListener("click", renderLevelSelect);
  muteBtn?.addEventListener("click", () => {
    SlingshotAudio.toggleMute();
    syncMuteIcon();
  });

  document.getElementById("slingEndLevelsBtn")?.addEventListener("click", () => {
    closeModal("slingshotEndModal");
    renderLevelSelect();
  });
  document.getElementById("slingEndRetryBtn")?.addEventListener("click", () => {
    closeModal("slingshotEndModal");
    SlingshotGame.restartLevel();
  });
  document.getElementById("slingEndNextBtn")?.addEventListener("click", () => {
    closeModal("slingshotEndModal");
    SlingshotGame.nextLevel();
  });
}

// =========================================================================
// WHATSAPP GRUP ASİSTANI KONTROLCÜSÜ
// =========================================================================
function formatWaBubbleText(text) {
  let html = escapeHtml(text);
  html = html.replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>");
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  return html;
}

async function loadWhatsAppScreen() {
  try {
    const [{ data: cfg }, { data: hist }, { data: rep }, { data: tgSt }] = await Promise.all([
      apiRequest("/api/whatsapp/config"),
      apiRequest("/api/whatsapp/history"),
      apiRequest("/api/whatsapp/report?period=weekly"),
      apiRequest("/api/telegram/status"),
    ]);

    document.getElementById("waGroupNameInput").value = cfg.group_name || "Süt Takibi";
    document.getElementById("waFreqSelect").value = cfg.report_frequency || "Haftalık";
    document.getElementById("waPhoneInput").value = cfg.phone_number || "";
    document.getElementById("waTokenInput").value = cfg.verify_token || "suru-takip-wp-token";
    const tgChatEl = document.getElementById("tgChatIdInput");
    if (tgChatEl) tgChatEl.value = cfg.telegram_chat_id || tgSt.chat_id || "";
    document.getElementById("waHeaderGroupName").textContent = `${cfg.group_name || "Süt Takibi"} (Telegram / WhatsApp)`;
    document.getElementById("waOpenRealAppBtn").href = rep.wa_link || "https://wa.me/";

    const tgBox = document.getElementById("tgConnectionBox");
    if (tgBox) {
      if (tgSt.static_mode) {
        tgBox.innerHTML = "<strong>Telegram Bot Bağlantısı:</strong> Gerçek Telegram mesajlaşması için uygulamayı Render sunucu linkinizden açıp <code>TELEGRAM_BOT_TOKEN</code> tanımlayın.";
      } else if (tgSt.token_configured) {
        tgBox.innerHTML = `✅ <strong>Telegram Bot Token Tanımlı!</strong> Webhook: <code>${escapeHtml(tgSt.webhook_url || "/api/telegram/webhook")}</code>` +
          (tgSt.chat_id ? ` · Aktif Chat ID: <code>${escapeHtml(tgSt.chat_id)}</code>` : " · Bota ilk mesajı atınca Chat ID otomatik bağlanır.");
      } else {
        tgBox.innerHTML = `⏳ <strong>Telegram Bot Bekliyor:</strong> Render Environment içine <code>TELEGRAM_BOT_TOKEN</code> ekleyip <strong>Telegram Webhook Bağla</strong> butonuna basın.`;
      }
    }

    const statusEl = document.getElementById("waSessionStatusText");
    statusEl.textContent = hist.pending_intent
      ? "⏳ Eksik bilgi bekleniyor — yanıtınızı yazın (veya 'iptal')"
      : `Bot aktif (${cfg.report_frequency || "Haftalık"} rapor) · Veriler otomatik tablolara işlenir`;

    const chatEl = document.getElementById("waChatMessages");
    const msgs = hist.messages || [];
    chatEl.innerHTML = msgs.length
      ? msgs
          .map(
            (m) => `
          <div class="wa-bubble ${escapeHtml(m.direction)}">
            <div>${formatWaBubbleText(m.message_text)}</div>
            <div class="wa-bubble-meta">
              ${m.action_summary ? escapeHtml(m.action_summary) + " · " : ""}${(m.created_at || "").slice(11, 16)}
            </div>
          </div>
        `
          )
          .join("")
      : `<div class="wa-bubble outgoing">👋 Grubunuza mesaj yazın; süt, doğum, yem, üreme ve sağlık kayıtları otomatik işlensin!</div>`;
    chatEl.scrollTop = chatEl.scrollHeight;
  } catch (err) {
    showToast(err.message || "WhatsApp ekranı yüklenemedi.", true);
  }
}

function initWhatsAppUI() {
  const sendMsg = async (text) => {
    const clean = (text || "").trim();
    if (!clean) return;
    try {
      const { data } = await apiRequest("/api/whatsapp/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: clean }),
      });
      document.getElementById("waMessageInput").value = "";
      await loadWhatsAppScreen();
      if (data.data_changed) {
        syncPastureHerd();
        showToast("WhatsApp mesajı tablolara işlendi!");
      }
    } catch (err) {
      showToast(err.message, true);
    }
  };

  document.getElementById("waChatForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMsg(document.getElementById("waMessageInput").value);
  });

  document.querySelectorAll(".wa-chip").forEach((chip) => {
    chip.addEventListener("click", () => sendMsg(chip.dataset.msg));
  });

  document.getElementById("waClearChatBtn")?.addEventListener("click", async () => {
    await apiRequest("/api/whatsapp/history", { method: "DELETE" });
    loadWhatsAppScreen();
  });

  document.getElementById("waSettingsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    await apiRequest("/api/whatsapp/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    showToast("WhatsApp grup ve rapor ayarları kaydedildi.");
    loadWhatsAppScreen();
  });

  const sendReport = async (period) => {
    const { data } = await apiRequest("/api/whatsapp/send-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ period }),
    });
    document.getElementById("waOpenRealAppBtn").href = data.wa_link || "https://wa.me/";
    await loadWhatsAppScreen();
    showToast(`${period === "monthly" ? "Aylık" : "Haftalık"} rapor WhatsApp grubuna eklendi.`);
  };

  document.getElementById("waSendWeeklyBtn")?.addEventListener("click", () => sendReport("weekly"));
  document.getElementById("waSendMonthlyBtn")?.addEventListener("click", () => sendReport("monthly"));
  document.getElementById("tgBindWebhookBtn")?.addEventListener("click", async () => {
    try {
      const { data } = await apiRequest("/api/telegram/set-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      showToast("Telegram webhook başarıyla bağlandı!");
      await loadWhatsAppScreen();
      if (data?.webhook_url) {
        console.info("Telegram webhook:", data.webhook_url);
      }
    } catch (err) {
      showToast(err.message || "Telegram webhook bağlanamadı.", true);
    }
  });
}
