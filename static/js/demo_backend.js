/**
 * GitHub Pages / Statik Mod İstemci Taraflı Karar Destek & Veri Motoru
 * Flask sunucusu olmadan tarayıcı içinde (localStorage) tüm iş kurallarını
 * ve REST uç noktalarını birebir çalıştırır.
 */
const StaticBackend = (() => {
  const STORAGE_KEY = "suru_takip_static_db_v1";

  const CHRONIC_KEYWORDS = [
    "mastitis",
    "mastit",
    "meme",
    "ayak",
    "tırnak",
    "tirnak",
    "topal",
    "laminitis",
  ];

  function isoDate(d) {
    return d.toISOString().slice(0, 10);
  }

  function addDays(dateStr, days) {
    const dt = new Date(dateStr + "T12:00:00Z");
    dt.setUTCDate(dt.getUTCDate() + days);
    return isoDate(dt);
  }

  function daysBetween(startStr, endStr) {
    const a = new Date(startStr + "T12:00:00Z");
    const b = new Date(endStr + "T12:00:00Z");
    return Math.round((b - a) / 86400000);
  }

  function todayIso() {
    return isoDate(new Date());
  }

  function ageLabel(birthDateStr) {
    if (!birthDateStr) return "-";
    const today = todayIso();
    const bDate = new Date(birthDateStr + "T12:00:00Z");
    const tDate = new Date(today + "T12:00:00Z");
    let months =
      (tDate.getUTCFullYear() - bDate.getUTCFullYear()) * 12 +
      (tDate.getUTCMonth() - bDate.getUTCMonth());
    if (tDate.getUTCDate() < bDate.getUTCDate()) months -= 1;
    months = Math.max(0, months);
    if (months === 0) {
      const days = Math.max(0, daysBetween(birthDateStr, today));
      return `${days} günlük`;
    }
    const years = Math.floor(months / 12);
    const rem = months % 12;
    if (years === 0) return `${rem} aylık`;
    if (rem === 0) return `${years} yaş`;
    return `${years} yaş ${rem} ay`;
  }

  function fileToDataUrl(file) {
    return new Promise((resolve) => {
      if (!file) return resolve("");
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result || "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    });
  }

  function createSeedDb() {
    const today = todayIso();
    const animals = [
      { id: 1, ear_tag: "TR-35-001421", name: "Sarıkız", breed: "Holstein", gender: "Dişi", birth_date: addDays(today, -1460), status: "Sağmal", mother_ear_tag: "TR-35-000810", father_ear_tag: "BOGA-HOL-901", head_photo_path: "", side_photo_path: "" },
      { id: 2, ear_tag: "TR-35-001422", name: "Karagöz", breed: "Holstein", gender: "Dişi", birth_date: addDays(today, -1280), status: "Sağmal", mother_ear_tag: "TR-35-000815", father_ear_tag: "BOGA-HOL-902", head_photo_path: "", side_photo_path: "" },
      { id: 3, ear_tag: "TR-35-001423", name: "Papatya", breed: "Simental", gender: "Dişi", birth_date: addDays(today, -1600), status: "Sağmal", mother_ear_tag: "TR-35-000790", father_ear_tag: "BOGA-SIM-401", head_photo_path: "", side_photo_path: "" },
      { id: 4, ear_tag: "TR-35-001424", name: "Benekli", breed: "Holstein", gender: "Dişi", birth_date: addDays(today, -1100), status: "Sağmal", mother_ear_tag: "TR-35-001421", father_ear_tag: "BOGA-HOL-901", head_photo_path: "", side_photo_path: "" },
      { id: 5, ear_tag: "TR-35-001425", name: "Nazlı", breed: "Montofon", gender: "Dişi", birth_date: addDays(today, -1520), status: "Kuru", mother_ear_tag: "TR-35-000701", father_ear_tag: "BOGA-MON-210", head_photo_path: "", side_photo_path: "" },
      { id: 6, ear_tag: "TR-35-001426", name: "Kınalı", breed: "Simental", gender: "Dişi", birth_date: addDays(today, -760), status: "Gebe", mother_ear_tag: "TR-35-001423", father_ear_tag: "BOGA-SIM-405", head_photo_path: "", side_photo_path: "" },
      { id: 7, ear_tag: "TR-35-001427", name: "Fındık", breed: "Holstein", gender: "Dişi", birth_date: addDays(today, -510), status: "Düve", mother_ear_tag: "TR-35-001422", father_ear_tag: "BOGA-HOL-902", head_photo_path: "", side_photo_path: "" },
      { id: 8, ear_tag: "TR-35-001428", name: "Sütçü", breed: "Holstein", gender: "Dişi", birth_date: addDays(today, -1340), status: "Sağmal", mother_ear_tag: "TR-35-000830", father_ear_tag: "BOGA-HOL-904", head_photo_path: "", side_photo_path: "" },
      { id: 9, ear_tag: "TR-35-001429", name: "Boncuk", breed: "Simental", gender: "Dişi", birth_date: addDays(today, -15), status: "Buzağı", mother_ear_tag: "TR-35-001423", father_ear_tag: "BOGA-SIM-405", head_photo_path: "", side_photo_path: "" },
      { id: 10, ear_tag: "TR-35-001430", name: "Paşa", breed: "Simental", gender: "Erkek", birth_date: addDays(today, -420), status: "Besi", mother_ear_tag: "TR-35-000845", father_ear_tag: "BOGA-SIM-401", head_photo_path: "", side_photo_path: "" },
    ].map((a) => ({
      ...a,
      qr_code_data: `SURUTAKIP:ANIMAL:${a.ear_tag}`,
      score_status: "Yeşil",
      created_at: today,
    }));

    const reproduction_events = [
      { id: 1, animal_id: 1, event_type: "Tohumlama", event_date: addDays(today, -221), bull_code: "BOGA-HOL-908", insemination_count: 1, result: "Gebe", notes: "1. tohumlamada tuttu." },
      { id: 2, animal_id: 1, event_type: "Gebelik Muayenesi", event_date: addDays(today, -171), bull_code: "", insemination_count: 1, result: "Gebe", notes: "Ultrason ile doğrulandı." },
      { id: 3, animal_id: 2, event_type: "Tohumlama", event_date: addDays(today, -21), bull_code: "BOGA-HOL-911", insemination_count: 2, result: "Beklemede", notes: "2. tohumlama denemesi." },
      { id: 4, animal_id: 8, event_type: "Tohumlama", event_date: addDays(today, -130), bull_code: "BOGA-HOL-909", insemination_count: 1, result: "Boş", notes: "1. tohumlama boş çıktı." },
      { id: 5, animal_id: 8, event_type: "Tohumlama", event_date: addDays(today, -105), bull_code: "BOGA-HOL-909", insemination_count: 2, result: "Boş", notes: "2. tohumlama boş çıktı." },
      { id: 6, animal_id: 8, event_type: "Tohumlama", event_date: addDays(today, -80), bull_code: "BOGA-HOL-909", insemination_count: 3, result: "Boş", notes: "3. tohumlama boş çıktı." },
      { id: 7, animal_id: 5, event_type: "Tohumlama", event_date: addDays(today, -268), bull_code: "BOGA-MON-215", insemination_count: 1, result: "Gebe", notes: "Sağlıklı gebelik." },
      { id: 8, animal_id: 6, event_type: "Tohumlama", event_date: addDays(today, -110), bull_code: "BOGA-SIM-409", insemination_count: 2, result: "Gebe", notes: "2. tohumlamada gebe kaldı." },
    ];

    const automated_tasks = [
      { id: 1, animal_id: 1, task_type: "Kuruya Çıkarma", due_date: addDays(today, 2), is_completed: false, source_event_id: 1 },
      { id: 2, animal_id: 1, task_type: "Doğum Bölmesi Hazırlığı", due_date: addDays(today, 47), is_completed: false, source_event_id: 1 },
      { id: 3, animal_id: 1, task_type: "Tahmini Doğum", due_date: addDays(today, 62), is_completed: false, source_event_id: 1 },
      { id: 4, animal_id: 2, task_type: "21. Gün Kızgınlık Kontrolü", due_date: today, is_completed: false, source_event_id: 3 },
      { id: 5, animal_id: 2, task_type: "Gebelik Muayenesi", due_date: addDays(today, 29), is_completed: false, source_event_id: 3 },
      { id: 6, animal_id: 5, task_type: "Doğum Bölmesi Hazırlığı", due_date: today, is_completed: false, source_event_id: 7 },
      { id: 7, animal_id: 5, task_type: "Tahmini Doğum", due_date: addDays(today, 15), is_completed: false, source_event_id: 7 },
      { id: 8, animal_id: 9, task_type: "Boynuz Köreltme", due_date: today, is_completed: false, source_event_id: null },
      { id: 9, animal_id: 9, task_type: "Sütten Kesme", due_date: addDays(today, 50), is_completed: false, source_event_id: null },
      { id: 10, animal_id: 9, task_type: "İlk Tohumlama Hedefi", due_date: addDays(today, 420), is_completed: false, source_event_id: null },
    ];

    const health_records = [
      { id: 1, animal_id: 2, record_type: "Tedavi/İlaç", treatment_name: "Mastijet Fort (Meme İçi Antibiyotik)", treatment_date: addDays(today, -2), withdrawal_days: 5, withdrawal_end_date: addDays(today, 3), lesion_photo_path: "", notes: "Sol ön meme lobunda hafif sertlik için 3 tüp uygulandı." },
      { id: 2, animal_id: 8, record_type: "Tedavi/İlaç", treatment_name: "Subklinik Mastitis Tedavisi", treatment_date: addDays(today, -45), withdrawal_days: 4, withdrawal_end_date: addDays(today, -41), lesion_photo_path: "", notes: "Tekrarlayan kontrol kaydı." },
      { id: 3, animal_id: 8, record_type: "Tedavi/İlaç", treatment_name: "Ayak / Tırnak Bakımı ve Bandaj", treatment_date: addDays(today, -18), withdrawal_days: 4, withdrawal_end_date: addDays(today, -14), lesion_photo_path: "", notes: "Tekrarlayan kontrol kaydı." },
      { id: 4, animal_id: 1, record_type: "Aşı", treatment_name: "Şap Aşısı (Sonbahar)", treatment_date: addDays(today, -40), withdrawal_days: 0, withdrawal_end_date: null, lesion_photo_path: "", notes: "Rutin sürü aşılama." },
    ];

    const tankHist = [
      [9, 64.0, 58.0],
      [8, 65.5, 59.5],
      [7, 65.0, 59.0],
      [6, 66.0, 60.0],
      [5, 64.5, 58.5],
      [4, 65.0, 59.0],
      [3, 66.0, 60.0],
      [2, 65.5, 59.5],
      [1, 58.0, 53.0],
    ];
    let milkId = 1;
    const milk_records = tankHist.map(([dAgo, m, e]) => {
      const tot = Number((m + e).toFixed(2));
      return {
        id: milkId++,
        record_date: addDays(today, -dAgo),
        record_scope: "Sürü Tank Toplamı",
        animal_id: null,
        morning_liters: m,
        evening_liters: e,
        total_liters: tot,
        active_milking_count: 5,
        avg_per_animal: Number((tot / 5).toFixed(2)),
      };
    });
    [3, 2, 1].forEach((dAgo) => {
      milk_records.push({ id: milkId++, record_date: addDays(today, -dAgo), record_scope: "Bireysel", animal_id: 1, morning_liters: 15, evening_liters: 13.5, total_liters: 28.5, active_milking_count: 1, avg_per_animal: 28.5 });
      milk_records.push({ id: milkId++, record_date: addDays(today, -dAgo), record_scope: "Bireysel", animal_id: 4, morning_liters: 10, evening_liters: 9, total_liters: 19, active_milking_count: 1, avg_per_animal: 19 });
    });

    const feeds = [
      { id: 1, feed_name: "Süt Yemi (21 HP)", current_stock_kg: 1150, daily_consumption_kg: 62, unit_price_per_kg: 12.8 },
      { id: 2, feed_name: "Mısır Silajı", current_stock_kg: 3400, daily_consumption_kg: 210, unit_price_per_kg: 2.6 },
      { id: 3, feed_name: "Kuru Yonca Otu", current_stock_kg: 220, daily_consumption_kg: 55, unit_price_per_kg: 7.2 },
      { id: 4, feed_name: "Arpa Ezmesi", current_stock_kg: 450, daily_consumption_kg: 28, unit_price_per_kg: 9.5 },
    ].map((f) => ({
      ...f,
      estimated_days_left: Number((f.current_stock_kg / f.daily_consumption_kg).toFixed(1)),
    }));

    const db = {
      milk_price_per_liter: 17.5,
      animals,
      reproduction_events,
      automated_tasks,
      health_records,
      milk_records,
      feeds,
      nextId: 200,
    };
    recalculateAllScores(db);
    return db;
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const seeded = createSeedDb();
    saveDb(seeded);
    return seeded;
  }

  function saveDb(db) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  }

  function resetDemoDb() {
    const seeded = createSeedDb();
    saveDb(seeded);
    return seeded;
  }

  function nextId(db) {
    db.nextId = (db.nextId || 200) + 1;
    return db.nextId;
  }

  function herdAvgMilk(db) {
    const tanks = db.milk_records
      .filter((r) => r.record_scope === "Sürü Tank Toplamı")
      .sort((a, b) => b.record_date.localeCompare(a.record_date))
      .slice(0, 7)
      .filter((r) => r.avg_per_animal > 0);
    if (!tanks.length) return 0;
    return tanks.reduce((s, r) => s + r.avg_per_animal, 0) / tanks.length;
  }

  function recalculateAllScores(db) {
    const today = todayIso();
    const ninetyAgo = addDays(today, -90);
    const herdAvg = herdAvgMilk(db);

    db.animals.forEach((animal) => {
      const events = db.reproduction_events.filter((e) => e.animal_id === animal.id);
      const lastCalving = events
        .filter((e) => e.event_type === "Doğum")
        .sort((a, b) => b.event_date.localeCompare(a.event_date))[0];
      const cutoff = lastCalving ? lastCalving.event_date : "1900-01-01";
      const cycleInsems = events.filter(
        (e) => e.event_type === "Tohumlama" && e.event_date >= cutoff
      );
      const failedCount = cycleInsems.filter((e) => e.result === "Boş").length;
      const maxInsem = cycleInsems.reduce(
        (mx, e) => Math.max(mx, e.insemination_count || 1),
        0
      );

      const recentHealth = db.health_records.filter(
        (h) =>
          h.animal_id === animal.id &&
          h.treatment_date >= ninetyAgo &&
          h.treatment_date <= today
      );
      const chronicCount = recentHealth.filter((h) => {
        const hay = `${h.treatment_name || ""} ${h.notes || ""}`.toLowerCase();
        return CHRONIC_KEYWORDS.some((kw) => hay.includes(kw));
      }).length;

      if (failedCount >= 3 || maxInsem >= 3 || chronicCount >= 2) {
        animal.score_status = "Kırmızı";
        return;
      }

      let lowYield = false;
      if (herdAvg > 0 && animal.status === "Sağmal") {
        const indiv = db.milk_records
          .filter((m) => m.animal_id === animal.id && m.record_scope === "Bireysel")
          .sort((a, b) => b.record_date.localeCompare(a.record_date))
          .slice(0, 7);
        if (indiv.length) {
          const avg = indiv.reduce((s, r) => s + r.total_liters, 0) / indiv.length;
          if (avg <= herdAvg * 0.85) lowYield = true;
        }
      }

      if (maxInsem === 2 || lowYield) {
        animal.score_status = "Sarı";
        return;
      }
      animal.score_status = "Yeşil";
    });
  }

  function getActiveWithdrawalForAnimal(db, animalId) {
    const today = todayIso();
    const active = db.health_records
      .filter(
        (h) =>
          h.animal_id === animalId &&
          h.withdrawal_days > 0 &&
          h.withdrawal_end_date &&
          h.withdrawal_end_date >= today
      )
      .sort((a, b) => b.withdrawal_end_date.localeCompare(a.withdrawal_end_date))[0];
    if (!active) return null;
    const rem = Math.max(1, daysBetween(today, active.withdrawal_end_date) + 1);
    const animal = db.animals.find((a) => a.id === animalId);
    return {
      record_id: active.id,
      animal_id: animalId,
      ear_tag: animal ? animal.ear_tag : "",
      animal_name: animal ? animal.name || "" : "",
      treatment_name: active.treatment_name,
      treatment_date: active.treatment_date,
      withdrawal_end_date: active.withdrawal_end_date,
      remaining_days: rem,
      warning_text: `DİKKAT: ${animal ? animal.ear_tag + " küpeli" : "Bu"} hayvanın sütü ${rem} gün daha ana tanka dökülmemelidir!`,
    };
  }

  function evaluateMilkAnomaly(db) {
    const tanks = db.milk_records
      .filter((r) => r.record_scope === "Sürü Tank Toplamı")
      .sort((a, b) => b.record_date.localeCompare(a.record_date))
      .slice(0, 8);
    if (tanks.length < 2) return null;
    const latest = tanks[0];
    const base = tanks.slice(1);
    const avgTot = base.reduce((s, r) => s + r.total_liters, 0) / base.length;
    const avgPer = base.reduce((s, r) => s + r.avg_per_animal, 0) / base.length;
    if (avgTot <= 0) return null;

    const dropTot = ((avgTot - latest.total_liters) / avgTot) * 100;
    const dropPer = avgPer > 0 ? ((avgPer - latest.avg_per_animal) / avgPer) * 100 : 0;
    const maxDrop = Math.max(dropTot, dropPer);
    if (maxDrop >= 8.0) {
      return {
        has_anomaly: true,
        latest_date: latest.record_date,
        latest_total_liters: Number(latest.total_liters.toFixed(2)),
        avg_7d_total_liters: Number(avgTot.toFixed(2)),
        drop_pct: Number(maxDrop.toFixed(1)),
        message: `Dün toplam sütünüz son 7 günlük ortalamanın altında kaldı (%${maxDrop.toFixed(1)} düşüş: ${latest.total_liters.toFixed(1)} L / 7g ort. ${avgTot.toFixed(1)} L); gizli mastitis, su kesintisi, ısı stresi veya yem kaynaklı bir sorun olabilir.`,
      };
    }
    return null;
  }

  function feedProfitability(db) {
    const feeds = db.feeds.map((f) => ({
      ...f,
      daily_cost_tl: Number((f.daily_consumption_kg * f.unit_price_per_kg).toFixed(2)),
      is_low_stock: f.daily_consumption_kg > 0 && f.estimated_days_left <= 5.0,
    }));
    const dailyCost = feeds.reduce((s, f) => s + f.daily_cost_tl, 0);
    const latestTank = db.milk_records
      .filter((r) => r.record_scope === "Sürü Tank Toplamı")
      .sort((a, b) => b.record_date.localeCompare(a.record_date))[0];
    const latestLiters = latestTank ? latestTank.total_liters : 0;
    const price = db.milk_price_per_liter || 17.5;
    const rev = latestLiters * price;
    const margin = rev - dailyCost;
    const pct = rev > 0 ? (margin / rev) * 100 : 0;
    return {
      milk_price_per_liter: Number(price.toFixed(2)),
      latest_tank_liters: Number(latestLiters.toFixed(2)),
      latest_tank_date: latestTank ? latestTank.record_date : null,
      daily_milk_revenue_tl: Number(rev.toFixed(2)),
      daily_feed_cost_tl: Number(dailyCost.toFixed(2)),
      daily_gross_margin_tl: Number(margin.toFixed(2)),
      gross_margin_pct: Number(pct.toFixed(1)),
      low_stock_feeds: feeds.filter((f) => f.is_low_stock),
    };
  }

  function checkInbreeding(db, animal, bullCode) {
    const bull = (bullCode || "").trim().toUpperCase();
    if (!bull) return { has_warning: false, risk_level: "Yok", reasons: [] };
    const reasons = [];
    const father = (animal.father_ear_tag || "").trim().toUpperCase();
    const motherTag = (animal.mother_ear_tag || "").trim().toUpperCase();
    if (father && bull === father) {
      reasons.push(`Seçilen boğa/tohum kodu (${bull}), hayvanın babası (${father}) ile birebir eşleşiyor.`);
    }
    if (motherTag && bull === motherTag) {
      reasons.push(`Girilen kod (${bull}), hayvanın anne küpe numarası (${motherTag}) ile aynı.`);
    }
    if (motherTag) {
      const mother = db.animals.find((a) => a.ear_tag.toUpperCase() === motherTag);
      if (mother && (mother.father_ear_tag || "").trim().toUpperCase() === bull) {
        reasons.push(`Seçilen boğa kodu (${bull}), hayvanın anne tarafından dedesi ile eşleşiyor.`);
      }
    }
    if (reasons.length) {
      return {
        has_warning: true,
        risk_level: "Yüksek",
        reasons,
        message: "AKRABALI YETİŞTİRME UYARISI: " + reasons.join(" "),
      };
    }
    return { has_warning: false, risk_level: "Yok", reasons: [] };
  }

  function enrichAnimal(db, a, includeRelations = false) {
    const today = todayIso();
    const out = {
      ...a,
      age_label: ageLabel(a.birth_date),
      active_withdrawal: getActiveWithdrawalForAnimal(db, a.id),
      herd_avg_milk: Number(herdAvgMilk(db).toFixed(2)),
    };
    if (includeRelations) {
      out.reproduction_events = db.reproduction_events
        .filter((e) => e.animal_id === a.id)
        .sort((x, y) => y.event_date.localeCompare(x.event_date));
      out.automated_tasks = db.automated_tasks
        .filter((t) => t.animal_id === a.id)
        .sort((x, y) => x.due_date.localeCompare(y.due_date));
      out.health_records = db.health_records
        .filter((h) => h.animal_id === a.id)
        .sort((x, y) => y.treatment_date.localeCompare(x.treatment_date))
        .map((h) => ({
          ...h,
          is_withdrawal_active: Boolean(
            h.withdrawal_days > 0 && h.withdrawal_end_date && h.withdrawal_end_date >= today
          ),
          remaining_withdrawal_days:
            h.withdrawal_days > 0 && h.withdrawal_end_date && h.withdrawal_end_date >= today
              ? Math.max(1, daysBetween(today, h.withdrawal_end_date) + 1)
              : 0,
        }));
      out.milk_records = db.milk_records
        .filter((m) => m.animal_id === a.id && m.record_scope === "Bireysel")
        .sort((x, y) => y.record_date.localeCompare(x.record_date));
    }
    return out;
  }

  function makeErr(status, msg, extra = {}) {
    const err = new Error(msg);
    err.status = status;
    err.data = { error: msg, ...extra };
    return err;
  }

  async function parseBody(options) {
    if (!options || !options.body) return {};
    if (options.body instanceof FormData) {
      const obj = {};
      for (const [k, v] of options.body.entries()) {
        if (v instanceof File) {
          obj[k] = await fileToDataUrl(v);
        } else {
          obj[k] = v;
        }
      }
      return obj;
    }
    if (typeof options.body === "string") {
      try {
        return JSON.parse(options.body);
      } catch (_) {
        return {};
      }
    }
    return options.body;
  }

  async function handleRequest(rawUrl, options = {}) {
    const db = loadDb();
    const method = (options.method || "GET").toUpperCase();
    const u = new URL(rawUrl, "http://localhost");
    const path = u.pathname;
    const today = todayIso();

    // Dashboard
    if (path === "/api/dashboard" && method === "GET") {
      const activeMilking = db.animals.filter((a) => a.status === "Sağmal").length;
      const pregnantCount = db.animals.filter((a) => {
        if (a.status === "Gebe") return true;
        if (a.status === "Sağmal" || a.status === "Kuru") {
          const evs = db.reproduction_events.filter((e) => e.animal_id === a.id);
          const calv = evs.filter((e) => e.event_type === "Doğum").sort((x, y) => y.event_date.localeCompare(x.event_date))[0];
          const cut = calv ? calv.event_date : "1900-01-01";
          return evs.some((e) => e.event_type === "Gebelik Muayenesi" && e.result === "Gebe" && e.event_date >= cut);
        }
        return false;
      }).length;

      const tanks = db.milk_records
        .filter((r) => r.record_scope === "Sürü Tank Toplamı")
        .sort((a, b) => b.record_date.localeCompare(a.record_date));
      const todayTank = tanks.find((t) => t.record_date === today);
      const latestTank = todayTank || tanks[0];

      const withdrawals = [];
      const seenA = new Set();
      db.animals.forEach((a) => {
        if (seenA.has(a.id)) return;
        const w = getActiveWithdrawalForAnimal(db, a.id);
        if (w) {
          seenA.add(a.id);
          withdrawals.push(w);
        }
      });

      const prof = feedProfitability(db);
      const cutoff = addDays(today, 3);
      const tasksDue = db.automated_tasks
        .filter((t) => !t.is_completed && t.due_date <= cutoff)
        .sort((a, b) => a.due_date.localeCompare(b.due_date))
        .map((t) => {
          const a = db.animals.find((x) => x.id === t.animal_id);
          const off = daysBetween(today, t.due_date);
          return {
            ...t,
            animal_ear_tag: a ? a.ear_tag : "",
            animal_name: a ? a.name || "" : "",
            days_offset: off,
            urgency: off < 0 ? "overdue" : off === 0 ? "today" : "upcoming",
          };
        });

      return {
        today,
        summary_cards: {
          total_animals: db.animals.length,
          active_milking: activeMilking,
          pregnant_count: pregnantCount,
          today_avg_milk_liters: latestTank ? latestTank.avg_per_animal : 0,
          latest_milk_date: latestTank ? latestTank.record_date : null,
          is_today_milk_entered: Boolean(todayTank),
        },
        critical_alerts: {
          active_withdrawals: withdrawals,
          milk_anomaly: evaluateMilkAnomaly(db),
          low_stock_feeds: prof.low_stock_feeds,
        },
        tasks_due: tasksDue,
        feed_profitability: prof,
      };
    }

    // Milk price
    if (path === "/api/settings/milk-price" && method === "PUT") {
      const body = await parseBody(options);
      const price = parseFloat(body.milk_price_per_liter);
      if (Number.isNaN(price) || price < 0) throw makeErr(400, "Geçerli fiyat giriniz.");
      db.milk_price_per_liter = price;
      saveDb(db);
      return { milk_price_per_liter: Number(price.toFixed(2)) };
    }

    // Animals list / create
    if (path === "/api/animals" && method === "GET") {
      const q = (u.searchParams.get("q") || "").trim().toLowerCase();
      const status = (u.searchParams.get("status") || "").trim();
      const score = (u.searchParams.get("score") || "").trim();
      return db.animals
        .filter((a) => {
          if (status && a.status !== status) return false;
          if (score && a.score_status !== score) return false;
          if (q) {
            const hay = `${a.ear_tag} ${a.name || ""} ${a.breed}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => a.ear_tag.localeCompare(b.ear_tag))
        .map((a) => enrichAnimal(db, a, false));
    }

    if (path === "/api/animals" && method === "POST") {
      const body = await parseBody(options);
      const tag = (body.ear_tag || "").trim().toUpperCase();
      if (!tag) throw makeErr(400, "Küpe numarası zorunludur.");
      if (db.animals.some((a) => a.ear_tag === tag)) throw makeErr(409, `${tag} zaten kayıtlı.`);
      const animal = {
        id: nextId(db),
        ear_tag: tag,
        name: (body.name || "").trim(),
        breed: body.breed || "Holstein",
        gender: body.gender || "Dişi",
        birth_date: body.birth_date || today,
        status: body.status || "Sağmal",
        mother_ear_tag: (body.mother_ear_tag || "").trim().toUpperCase(),
        father_ear_tag: (body.father_ear_tag || "").trim().toUpperCase(),
        head_photo_path: typeof body.head_photo === "string" ? body.head_photo : "",
        side_photo_path: typeof body.side_photo === "string" ? body.side_photo : "",
        qr_code_data: `SURUTAKIP:ANIMAL:${tag}`,
        score_status: "Yeşil",
        created_at: today,
      };
      db.animals.push(animal);
      saveDb(db);
      return enrichAnimal(db, animal, true);
    }

    // By QR
    if (path.startsWith("/api/animals/by-qr/") && method === "GET") {
      const code = decodeURIComponent(path.replace("/api/animals/by-qr/", "")).trim();
      const tag = code.split("SURUTAKIP:ANIMAL:").pop().trim().toUpperCase();
      const animal =
        db.animals.find((a) => a.qr_code_data === code || a.ear_tag === tag) ||
        db.animals.find((a) => a.ear_tag.toUpperCase().includes(tag));
      if (!animal) throw makeErr(404, "QR koduna ait hayvan bulunamadı.");
      return enrichAnimal(db, animal, true);
    }

    // Animal photos
    const photoMatch = path.match(/^\/api\/animals\/(\d+)\/photos$/);
    if (photoMatch && method === "POST") {
      const animal = db.animals.find((a) => a.id === Number(photoMatch[1]));
      if (!animal) throw makeErr(404, "Hayvan bulunamadı.");
      const body = await parseBody(options);
      if (body.head_photo) animal.head_photo_path = body.head_photo;
      if (body.side_photo) animal.side_photo_path = body.side_photo;
      saveDb(db);
      return enrichAnimal(db, animal, false);
    }

    // Animal detail / update
    const animalMatch = path.match(/^\/api\/animals\/(\d+)$/);
    if (animalMatch) {
      const animal = db.animals.find((a) => a.id === Number(animalMatch[1]));
      if (!animal) throw makeErr(404, "Hayvan bulunamadı.");
      if (method === "GET") return enrichAnimal(db, animal, true);
      if (method === "PUT") {
        const body = await parseBody(options);
        ["name", "breed", "gender", "status", "birth_date"].forEach((k) => {
          if (body[k] !== undefined) animal[k] = body[k];
        });
        if (body.ear_tag && body.ear_tag.trim()) {
          animal.ear_tag = body.ear_tag.trim().toUpperCase();
          animal.qr_code_data = `SURUTAKIP:ANIMAL:${animal.ear_tag}`;
        }
        if (body.mother_ear_tag !== undefined) animal.mother_ear_tag = (body.mother_ear_tag || "").trim().toUpperCase();
        if (body.father_ear_tag !== undefined) animal.father_ear_tag = (body.father_ear_tag || "").trim().toUpperCase();
        recalculateAllScores(db);
        saveDb(db);
        return enrichAnimal(db, animal, true);
      }
    }

    // Inbreeding pre-check
    if (path === "/api/reproduction/check-inbreeding" && method === "POST") {
      const body = await parseBody(options);
      const animal = db.animals.find((a) => a.id === Number(body.animal_id));
      if (!animal) throw makeErr(404, "Hayvan bulunamadı.");
      return checkInbreeding(db, animal, body.bull_code);
    }

    // Create reproduction event
    if (path === "/api/reproduction" && method === "POST") {
      const body = await parseBody(options);
      const animal = db.animals.find((a) => a.id === Number(body.animal_id));
      if (!animal) throw makeErr(404, "Hayvan bulunamadı.");
      const bullCode = (body.bull_code || "").trim().toUpperCase();

      if (body.event_type === "Tohumlama" && bullCode && !body.confirm_inbreeding) {
        const warn = checkInbreeding(db, animal, bullCode);
        if (warn.has_warning) {
          throw makeErr(409, warn.message, { inbreeding_warning: warn, requires_confirmation: true });
        }
      }

      const evDate = body.event_date || today;
      let count = 1;
      if (body.event_type === "Tohumlama") {
        const lastCalv = db.reproduction_events
          .filter((e) => e.animal_id === animal.id && e.event_type === "Doğum")
          .sort((a, b) => b.event_date.localeCompare(a.event_date))[0];
        const cut = lastCalv ? lastCalv.event_date : "1900-01-01";
        count =
          db.reproduction_events.filter(
            (e) => e.animal_id === animal.id && e.event_type === "Tohumlama" && e.event_date >= cut
          ).length + 1;
      }

      const ev = {
        id: nextId(db),
        animal_id: animal.id,
        event_type: body.event_type,
        event_date: evDate,
        bull_code: bullCode,
        insemination_count: count,
        result: body.event_type === "Doğum" && (!body.result || body.result === "Beklemede") ? "Gebe" : body.result || "Beklemede",
        notes: body.notes || "",
      };
      db.reproduction_events.push(ev);

      const createdTasks = [];
      if (ev.event_type === "Tohumlama") {
        const stale = ["21. Gün Kızgınlık Kontrolü", "Gebelik Muayenesi", "Kuruya Çıkarma", "Doğum Bölmesi Hazırlığı", "Tahmini Doğum"];
        db.automated_tasks = db.automated_tasks.filter(
          (t) => !(t.animal_id === animal.id && !t.is_completed && stale.includes(t.task_type))
        );
        [
          ["21. Gün Kızgınlık Kontrolü", 21],
          ["Gebelik Muayenesi", 50],
          ["Kuruya Çıkarma", 223],
          ["Doğum Bölmesi Hazırlığı", 268],
          ["Tahmini Doğum", 283],
        ].forEach(([tt, off]) => {
          const task = { id: nextId(db), animal_id: animal.id, task_type: tt, due_date: addDays(evDate, off), is_completed: false, source_event_id: ev.id };
          db.automated_tasks.push(task);
          createdTasks.push(task);
        });
      } else if (ev.event_type === "Gebelik Muayenesi") {
        db.automated_tasks.forEach((t) => {
          if (t.animal_id === animal.id && ["21. Gün Kızgınlık Kontrolü", "Gebelik Muayenesi"].includes(t.task_type)) t.is_completed = true;
        });
        if (ev.result === "Gebe" && animal.status === "Düve") animal.status = "Gebe";
        if (ev.result === "Boş") {
          const clr = ["Kuruya Çıkarma", "Doğum Bölmesi Hazırlığı", "Tahmini Doğum"];
          db.automated_tasks = db.automated_tasks.filter((t) => !(t.animal_id === animal.id && !t.is_completed && clr.includes(t.task_type)));
        }
      } else if (ev.event_type === "Kuruya Çıkarma") {
        animal.status = "Kuru";
        db.automated_tasks.forEach((t) => {
          if (t.animal_id === animal.id && t.task_type === "Kuruya Çıkarma") t.is_completed = true;
        });
      } else if (ev.event_type === "Doğum") {
        animal.status = "Sağmal";
        db.automated_tasks.forEach((t) => {
          if (t.animal_id === animal.id && ["Kuruya Çıkarma", "Doğum Bölmesi Hazırlığı", "Tahmini Doğum"].includes(t.task_type)) t.is_completed = true;
        });
      }

      let createdCalf = null;
      if (ev.event_type === "Doğum" && body.calf && body.calf.ear_tag) {
        const calfTag = body.calf.ear_tag.trim().toUpperCase();
        if (db.animals.some((a) => a.ear_tag === calfTag)) throw makeErr(409, `Buzağı küpesi (${calfTag}) zaten kayıtlı.`);
        createdCalf = {
          id: nextId(db),
          ear_tag: calfTag,
          name: body.calf.name || "",
          breed: animal.breed,
          gender: body.calf.gender || "Dişi",
          birth_date: evDate,
          status: "Buzağı",
          mother_ear_tag: animal.ear_tag,
          father_ear_tag: bullCode,
          head_photo_path: "",
          side_photo_path: "",
          qr_code_data: `SURUTAKIP:ANIMAL:${calfTag}`,
          score_status: "Yeşil",
          created_at: today,
        };
        db.animals.push(createdCalf);
        const calfSched = [
          ["Kolostrum İlk 2 Saat", 0],
          ["Boynuz Köreltme", 15],
          ["Sütten Kesme", 65],
        ];
        if (createdCalf.gender === "Dişi") calfSched.push(["İlk Tohumlama Hedefi", 435]);
        calfSched.forEach(([tt, off]) => {
          const ct = { id: nextId(db), animal_id: createdCalf.id, task_type: tt, due_date: addDays(evDate, off), is_completed: false, source_event_id: ev.id };
          db.automated_tasks.push(ct);
          createdTasks.push(ct);
        });
      }

      recalculateAllScores(db);
      saveDb(db);
      return { event: ev, animal, created_tasks: createdTasks, created_calf: createdCalf };
    }

    // Task toggle
    const taskMatch = path.match(/^\/api\/tasks\/(\d+)\/toggle$/);
    if (taskMatch && method === "PATCH") {
      const task = db.automated_tasks.find((t) => t.id === Number(taskMatch[1]));
      if (!task) throw makeErr(404, "Görev bulunamadı.");
      const body = await parseBody(options);
      task.is_completed = body.is_completed !== undefined ? Boolean(body.is_completed) : !task.is_completed;
      saveDb(db);
      return task;
    }

    // Milk GET / POST
    if (path === "/api/milk" && method === "GET") {
      const scope = u.searchParams.get("scope") || "";
      const days = Number(u.searchParams.get("days") || 14);
      const cut = addDays(today, -days);
      const recs = db.milk_records
        .filter((r) => (!scope || r.record_scope === scope) && r.record_date >= cut)
        .sort((a, b) => a.record_date.localeCompare(b.record_date));
      return { records: recs, anomaly: evaluateMilkAnomaly(db) };
    }

    if (path === "/api/milk" && method === "POST") {
      const body = await parseBody(options);
      const recDate = body.record_date || today;
      const scope = body.record_scope || "Sürü Tank Toplamı";
      const morning = parseFloat(body.morning_liters || 0);
      const evening = parseFloat(body.evening_liters || 0);
      const total = Number((morning + evening).toFixed(2));
      const animalId = scope === "Bireysel" ? Number(body.animal_id) : null;
      const activeCount = scope === "Bireysel" ? 1 : Number(body.active_milking_count || db.animals.filter((a) => a.status === "Sağmal").length || 1);
      const avg = activeCount > 0 ? Number((total / activeCount).toFixed(2)) : 0;

      let existing = scope === "Sürü Tank Toplamı"
        ? db.milk_records.find((r) => r.record_scope === scope && r.record_date === recDate)
        : null;
      if (existing) {
        existing.morning_liters = morning;
        existing.evening_liters = evening;
        existing.total_liters = total;
        existing.active_milking_count = activeCount;
        existing.avg_per_animal = avg;
      } else {
        existing = {
          id: nextId(db),
          record_date: recDate,
          record_scope: scope,
          animal_id: animalId,
          morning_liters: morning,
          evening_liters: evening,
          total_liters: total,
          active_milking_count: activeCount,
          avg_per_animal: avg,
        };
        db.milk_records.push(existing);
      }
      recalculateAllScores(db);
      saveDb(db);
      return { record: existing, anomaly: evaluateMilkAnomaly(db) };
    }

    // Health POST / BULK
    if (path === "/api/health" && method === "POST") {
      const body = await parseBody(options);
      const animal = db.animals.find((a) => a.id === Number(body.animal_id));
      if (!animal) throw makeErr(404, "Hayvan bulunamadı.");
      const tDate = body.treatment_date || today;
      const wDays = Math.max(0, parseInt(body.withdrawal_days || 0, 10));
      const wEnd = wDays > 0 ? addDays(tDate, wDays) : null;
      const rec = {
        id: nextId(db),
        animal_id: animal.id,
        record_type: body.record_type || "Tedavi/İlaç",
        treatment_name: body.treatment_name,
        treatment_date: tDate,
        withdrawal_days: wDays,
        withdrawal_end_date: wEnd,
        lesion_photo_path: typeof body.lesion_photo === "string" ? body.lesion_photo : "",
        notes: body.notes || "",
      };
      db.health_records.push(rec);
      recalculateAllScores(db);
      saveDb(db);
      return { record: rec, animal_score: animal.score_status };
    }

    if (path === "/api/health/bulk" && method === "POST") {
      const body = await parseBody(options);
      const ids = body.animal_ids || [];
      const targets = db.animals.filter((a) => ids.includes(a.id));
      if (!targets.length) throw makeErr(400, "En az bir hayvan seçiniz.");
      const tDate = body.treatment_date || today;
      const wDays = Math.max(0, parseInt(body.withdrawal_days || 0, 10));
      const wEnd = wDays > 0 ? addDays(tDate, wDays) : null;
      targets.forEach((a) => {
        db.health_records.push({
          id: nextId(db),
          animal_id: a.id,
          record_type: body.record_type || "Aşı",
          treatment_name: body.treatment_name,
          treatment_date: tDate,
          withdrawal_days: wDays,
          withdrawal_end_date: wEnd,
          lesion_photo_path: "",
          notes: body.notes || "",
        });
      });
      recalculateAllScores(db);
      saveDb(db);
      return { created_count: targets.length, animals_affected: targets.map((a) => a.ear_tag) };
    }

    // Feeds GET / POST / PUT
    if (path === "/api/feeds" && method === "GET") {
      const prof = feedProfitability(db);
      const feeds = db.feeds
        .map((f) => ({
          ...f,
          daily_cost_tl: Number((f.daily_consumption_kg * f.unit_price_per_kg).toFixed(2)),
          is_low_stock: f.daily_consumption_kg > 0 && f.estimated_days_left <= 5,
        }))
        .sort((a, b) => a.estimated_days_left - b.estimated_days_left);
      return { feeds, profitability: prof };
    }

    if (path === "/api/feeds" && method === "POST") {
      const body = await parseBody(options);
      const stock = parseFloat(body.current_stock_kg || 0);
      const daily = parseFloat(body.daily_consumption_kg || 0);
      const price = parseFloat(body.unit_price_per_kg || 0);
      const feed = {
        id: nextId(db),
        feed_name: body.feed_name,
        bag_kg: Number(body.bag_kg) || null,
        current_stock_kg: stock,
        daily_consumption_kg: daily,
        unit_price_per_kg: price,
        estimated_days_left: daily > 0 ? Number((stock / daily).toFixed(1)) : 999,
      };
      db.feeds.push(feed);
      saveDb(db);
      return { feed, profitability: feedProfitability(db) };
    }

    const feedMatch = path.match(/^\/api\/feeds\/(\d+)$/);
    if (feedMatch && method === "PUT") {
      const feed = db.feeds.find((f) => f.id === Number(feedMatch[1]));
      if (!feed) throw makeErr(404, "Yem kalemi bulunamadı.");
      const body = await parseBody(options);
      if (body.bag_kg) feed.bag_kg = Number(body.bag_kg);
      if (body.current_stock_kg !== undefined) feed.current_stock_kg = parseFloat(body.current_stock_kg);
      if (body.daily_consumption_kg !== undefined) feed.daily_consumption_kg = parseFloat(body.daily_consumption_kg);
      if (body.unit_price_per_kg !== undefined) feed.unit_price_per_kg = parseFloat(body.unit_price_per_kg);
      feed.estimated_days_left =
        feed.daily_consumption_kg > 0 ? Number((feed.current_stock_kg / feed.daily_consumption_kg).toFixed(1)) : 999;
      saveDb(db);
      return { feed, profitability: feedProfitability(db) };
    }

    // WhatsApp Grup Botu & Rapor uç noktaları
    if (path.startsWith("/api/whatsapp") && typeof StaticWhatsAppBot !== "undefined") {
      StaticWhatsAppBot.ensureWaStore(db);
      const waHelpers = {
        todayIso,
        addDays,
        saveDb,
        feedProfitability,
        getActiveWithdrawalForAnimal,
        evaluateMilkAnomaly,
        recalculateAllScores,
        checkInbreeding,
      };
      if (path === "/api/whatsapp/config" && method === "GET") {
        saveDb(db);
        return db.wa_settings;
      }
      if (path === "/api/whatsapp/config" && method === "PUT") {
        const body = await parseBody(options);
        Object.assign(db.wa_settings, body);
        saveDb(db);
        return db.wa_settings;
      }
      if (path === "/api/whatsapp/history" && method === "GET") {
        saveDb(db);
        return {
          messages: db.wa_logs,
          pending_intent: db.wa_session.pending_intent,
          missing_field: db.wa_session.missing_field,
        };
      }
      if (path === "/api/whatsapp/history" && method === "DELETE") {
        db.wa_logs = [];
        db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
        StaticWhatsAppBot.ensureWaStore(db);
        saveDb(db);
        return { cleared: true };
      }
      if (path === "/api/whatsapp/message" && method === "POST") {
        const body = await parseBody(options);
        return StaticWhatsAppBot.processMessage(db, waHelpers, body.message || "");
      }
      if (path === "/api/whatsapp/report" && method === "GET") {
        const period = u.searchParams.get("period") || "weekly";
        const text = StaticWhatsAppBot.buildReport(db, waHelpers, period);
        const phone = (db.wa_settings.phone_number || "").replace(/\D/g, "");
        const waLink = phone
          ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
          : `https://wa.me/?text=${encodeURIComponent(text)}`;
        return { period, report_text: text, wa_link: waLink };
      }
      if (path === "/api/whatsapp/send-report" && method === "POST") {
        const body = await parseBody(options);
        const period = body.period || "weekly";
        const text = StaticWhatsAppBot.buildReport(db, waHelpers, period);
        StaticWhatsAppBot.addLog(db, "outgoing", text, `scheduled_report_${period}`, "Rapor gönderildi");
        saveDb(db);
        const phone = (db.wa_settings.phone_number || "").replace(/\D/g, "");
        const waLink = phone
          ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
          : `https://wa.me/?text=${encodeURIComponent(text)}`;
        return { report_text: text, sent_remote: false, wa_link: waLink };
      }
    }

    if (path === "/api/farms/current" && method === "GET") {
      return { id: 1, code: "DEMO", name: "Örnek Çiftlik (Demo)", is_demo: true, animal_count: db.animals.length };
    }
    if (path === "/api/farms" && method === "POST") {
      return { id: 1, code: "DEMO", name: "Yerel Demo Çiftlik", is_demo: true };
    }
    if (path.startsWith("/api/farms/lookup/") && method === "GET") {
      return { id: 1, code: "DEMO", name: "Örnek Çiftlik (Demo)", is_demo: true, animal_count: db.animals.length };
    }
    if (path === "/api/farms/load-demo" && method === "POST") {
      return { loaded: true, animal_count: db.animals.length };
    }
    if (path === "/api/farms/reset" && method === "POST") {
      resetDemoDb();
      return { reset: true };
    }
    if (path === "/api/telegram/status" && method === "GET") {
      return { token_configured: false, chat_id: "", webhook_url: "/api/telegram/webhook", static_mode: true };
    }
    if (path === "/api/telegram/set-webhook" && method === "POST") {
      throw makeErr(400, "Telegram webhook yalnızca canlı sunucu (Render) adresinden bağlanabilir.");
    }

    throw makeErr(404, `Desteklenmeyen statik uç nokta: ${path}`);
  }

  // Statik modda deterministik görsel QR rozeti SVG data URI üretir
  function buildQrDataUri(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const size = 21;
    const cell = 6;
    const q = 2;
    const total = (size + q * 2) * cell;
    let rects = "";
    const inFinder = (r, c) =>
      (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

    const drawFinder = (fr, fc) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const dark = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          if (dark) {
            rects += `<rect x="${(fc + c + q) * cell}" y="${(fr + r + q) * cell}" width="${cell}" height="${cell}"/>`;
          }
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    let seed = hash >>> 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (inFinder(r, c)) continue;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        if ((seed & 1) === 1) {
          rects += `<rect x="${(c + q) * cell}" y="${(r + q) * cell}" width="${cell}" height="${cell}"/>`;
        }
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total}" height="${total}"><rect width="100%" height="100%" fill="#ffffff"/><g fill="#111827">${rects}</g></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function openPrintableVetReport(animal) {
    const win = window.open("", "_blank");
    if (!win) return;
    const rowsRepro = (animal.reproduction_events || [])
      .map((e) => `<tr><td>${e.event_date}</td><td>${e.event_type}</td><td>${e.bull_code || "-"}</td><td>${e.result}</td></tr>`)
      .join("");
    const rowsHealth = (animal.health_records || [])
      .map((h) => `<tr><td>${h.treatment_date}</td><td>${h.record_type}</td><td>${h.treatment_name}</td><td>${h.withdrawal_days} gün</td></tr>`)
      .join("");
    win.document.write(`<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"><title>Veteriner Raporu - ${animal.ear_tag}</title>
      <style>body{font-family:sans-serif;padding:24px;color:#111827;}table{width:100%;border-collapse:collapse;margin-top:10px;}th,td{border:1px solid #d1d5db;padding:8px;text-align:left;}th{background:#f3f4f6;}</style>
      </head><body>
      <button onclick="window.print()" style="padding:10px 16px;background:#0f766e;color:#fff;border:none;border-radius:8px;font-weight:bold;cursor:pointer;">Yazdır / PDF Kaydet</button>
      <h1>${animal.ear_tag} ${animal.name ? "— " + animal.name : ""}</h1>
      <p>Irk: <strong>${animal.breed}</strong> | Yaş: <strong>${animal.age_label}</strong> | Durum: <strong>${animal.status}</strong> | Karne: <strong>${animal.score_status}</strong></p>
      ${animal.active_withdrawal ? `<div style="background:#fee2e2;border:2px solid #dc2626;padding:12px;border-radius:8px;font-weight:bold;color:#991b1b;">${animal.active_withdrawal.warning_text}</div>` : ""}
      <h3>Üreme Geçmişi</h3><table><thead><tr><th>Tarih</th><th>Olay</th><th>Boğa</th><th>Sonuç</th></tr></thead><tbody>${rowsRepro || "<tr><td colspan='4'>Kayıt yok</td></tr>"}</tbody></table>
      <h3>Sağlık &amp; Arınma Geçmişi</h3><table><thead><tr><th>Tarih</th><th>Tür</th><th>İşlem</th><th>Arınma</th></tr></thead><tbody>${rowsHealth || "<tr><td colspan='4'>Kayıt yok</td></tr>"}</tbody></table>
      </body></html>`);
    win.document.close();
  }

  return { handleRequest, buildQrDataUri, openPrintableVetReport, resetDemoDb };
})();
