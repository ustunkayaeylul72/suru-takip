/**
 * GitHub Pages / Statik Mod WhatsApp Grup Botu & Çok Turlu Diyalog Motoru
 * Flask backend'deki whatsapp_bot.py kurallarını tarayıcı içinde birebir çalıştırır.
 */
const StaticWhatsAppBot = (() => {
  const TR_MAP = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U" };

  function norm(s) {
    return String(s || "")
      .replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => TR_MAP[ch] || ch)
      .toLowerCase()
      .trim();
  }

  function ensureWaStore(db) {
    if (!db.wa_settings) {
      db.wa_settings = {
        group_name: "Süt Takibi",
        report_frequency: "Haftalık",
        phone_number: "",
        verify_token: "suru-takip-wp-token",
        auto_report_enabled: true,
      };
    }
    if (!db.wa_session) {
      db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    }
    if (!db.wa_logs) {
      db.wa_logs = [
        {
          id: 1,
          direction: "outgoing",
          message_text:
            "👋 *Süt Takibi* WhatsApp grubuna hoş geldiniz!\nBuraya defter tutar gibi günlük mesaj yazabilirsiniz:\n• `Sabah 68 akşam 62 litre süt`\n• `Sarıkız doğum yaptı` (eksik bilgi varsa size sorarım)\n• `Fındık tohumlandı BOGA-HOL-950`\n• `Yonca 500 kg geldi`\n• `Haftalık rapor`",
          parsed_intent: "welcome",
          action_summary: "",
          created_at: new Date().toISOString(),
        },
      ];
    }
  }

  function addLog(db, direction, text, intent = "", summary = "") {
    db.nextId = (db.nextId || 200) + 1;
    db.wa_logs.push({
      id: db.nextId,
      direction,
      message_text: text,
      parsed_intent: intent,
      action_summary: summary,
      created_at: new Date().toISOString(),
    });
    if (db.wa_logs.length > 80) db.wa_logs = db.wa_logs.slice(-80);
  }

  function findAnimal(db, text) {
    const raw = String(text || "");
    const m = raw.toUpperCase().match(/\bTR[- ]?\d{2}[- ]?\d{4,8}\b/);
    if (m) {
      const digits = m[0].replace(/[^0-9]/g, "");
      const found = db.animals.find((a) => a.ear_tag.replace(/[^0-9]/g, "").endsWith(digits));
      if (found) return found;
    }
    const nums = raw.match(/\b(\d{4,6})\b/g) || [];
    for (const num of nums) {
      const found = db.animals.find((a) => a.ear_tag.endsWith(num));
      if (found) return found;
    }
    const nText = norm(raw);
    const byNameLen = [...db.animals].sort((a, b) => (b.name || "").length - (a.name || "").length);
    for (const a of byNameLen) {
      if (a.name && a.name.trim().length >= 2) {
        const re = new RegExp(`\\b${norm(a.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
        if (re.test(nText)) return a;
      }
    }
    return null;
  }

  function extractEarTag(text) {
    const m = String(text || "").toUpperCase().match(/\bTR[- ]?\d{2}[- ]?\d{4,8}\b/);
    if (m) return m[0].replace(/ /g, "-");
    const m2 = String(text || "").match(/(?:kupe|küpe)\s*[:#]?\s*([A-Z0-9-]{4,20})/i);
    return m2 ? m2[1].trim().toUpperCase() : null;
  }

  function extractBull(text) {
    const m = String(text || "").toUpperCase().match(/\b(BOGA[-_A-Z0-9]{2,24})\b/);
    if (m) return m[1];
    const m2 = String(text || "").match(/(?:boga|boğa|tohum)\s*(?:kodu|no)?\s*[:#]?\s*([A-Z0-9_-]{3,24})/i);
    return m2 ? m2[1].trim().toUpperCase() : null;
  }

  const CALF_STOPWORDS = new Set([
    "disi", "erkek", "buzagi", "yavru", "adi", "isim", "ismi", "olsun",
    "koy", "koyalim", "kupe", "yok", "henuz", "anne", "annesi", "dogum",
    "dogurdu", "yapti", "oldu", "geldi", "dun", "bugun", "yeni", "dogan",
    "icin", "ile", "ve", "bir", "tane", "duve", "tosun", "var", "ama",
    "takilmadi", "takilmali", "gecici", "verildi",
  ]);

  function extractCalfName(text, mother) {
    let cleaned = String(text || "").replace(/\bTR[- ]?\d{2}[- ]?\d{4,8}\b/gi, " ");
    cleaned = cleaned.replace(/[,.;:!?\-/()]+/g, " ").trim();
    const mName = norm(mother.name || "");
    const mTag = norm(mother.ear_tag || "");

    const kept = [];
    for (const tok of cleaned.split(/\s+/)) {
      const nt = norm(tok);
      if (nt.length < 2 || /^\d+$/.test(nt)) continue;
      if (CALF_STOPWORDS.has(nt)) continue;
      if (mName && nt === mName) continue;
      if (mTag && mTag.includes(nt)) continue;
      kept.push(tok);
    }
    if (!kept.length) return "";
    return kept
      .slice(0, 2)
      .map((w) => w.charAt(0).toLocaleUpperCase("tr-TR") + w.slice(1).toLocaleLowerCase("tr-TR"))
      .join(" ");
  }

  function generateTempTag(db, mother, calfName) {
    const suffix = mother.ear_tag.replace(/[^0-9A-Z]/gi, "").slice(-4) || "000";
    const cleanName = norm(calfName).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    let idx = 1;
    while (true) {
      const cand = idx === 1 && cleanName ? `YAVRU-${suffix}-${cleanName}` : `YAVRU-${suffix}-${idx}`;
      if (!db.animals.some((a) => a.ear_tag === cand)) return cand;
      idx += 1;
    }
  }

  function buildReport(db, helpers, period = "weekly") {
    const today = helpers.todayIso();
    const days = period === "monthly" ? 30 : 7;
    const title = period === "monthly" ? "AYLIK SÜRÜ RAPORU (Son 30 Gün)" : "HAFTALIK SÜRÜ RAPORU (Son 7 Gün)";
    const cut = helpers.addDays(today, -days);

    const totalAnimals = db.animals.length;
    const milking = db.animals.filter((a) => a.status === "Sağmal").length;
    const calves = db.animals.filter((a) => a.status === "Buzağı").length;
    const pregnant = db.animals.filter((a) => a.status === "Gebe").length;

    const tanks = db.milk_records.filter((r) => r.record_scope === "Sürü Tank Toplamı" && r.record_date >= cut);
    const totalMilk = tanks.reduce((s, r) => s + r.total_liters, 0);
    const avgDaily = tanks.length ? totalMilk / tanks.length : 0;
    const avgCow = tanks.length ? tanks.reduce((s, r) => s + r.avg_per_animal, 0) / tanks.length : 0;

    const prof = helpers.feedProfitability(db);
    const locks = db.animals.map((a) => helpers.getActiveWithdrawalForAnimal(db, a.id)).filter(Boolean);
    const dueCut = helpers.addDays(today, 3);
    const tasks = db.automated_tasks.filter((t) => !t.is_completed && t.due_date <= dueCut).slice(0, 5);

    const lines = [
      `📊 *${title}*`,
      `📅 Tarih: ${today}`,
      "",
      `🐄 *Sürü:* ${totalAnimals} hayvan (${milking} sağmal, ${pregnant} gebe, ${calves} buzağı)`,
      `🥛 *Süt (${tanks.length} kayıt):* Toplam ${totalMilk.toFixed(1)} L · Günlük ort. ${avgDaily.toFixed(1)} L · Hayvan başı ${avgCow.toFixed(1)} L`,
      `💰 *Günlük Kârlılık:* Süt ${prof.daily_milk_revenue_tl.toFixed(0)} TL - Yem ${prof.daily_feed_cost_tl.toFixed(0)} TL = *Brüt ${prof.daily_gross_margin_tl.toFixed(0)} TL*`,
    ];
    if (locks.length) {
      lines.push(`🚫 *Süt Arınma Kilidi:* ${locks.map((w) => `${w.ear_tag} (${w.remaining_days}g)`).join(", ")}`);
    }
    if (prof.low_stock_feeds.length) {
      lines.push(`🌾 *Kritik Yem Stoğu:* ${prof.low_stock_feeds.map((f) => `${f.feed_name} (${f.estimated_days_left}g)`).join(", ")}`);
    }
    if (tasks.length) {
      lines.push("", "⏰ *Yaklaşan Görevler:*");
      tasks.forEach((t) => {
        const a = db.animals.find((x) => x.id === t.animal_id);
        lines.push(`• ${t.due_date} — ${a ? a.ear_tag : ""}: ${t.task_type}`);
      });
    }
    return lines.join("\n");
  }

  function processMessage(db, helpers, messageText) {
    ensureWaStore(db);
    const raw = String(messageText || "").trim();
    if (!raw) return { reply: "Lütfen bir mesaj yazın.", intent: "empty", data_changed: false };

    let n = norm(raw);
    if (n.startsWith("/")) {
      n = n.replace(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?/i, "$1").trim();
    }
    addLog(db, "incoming", raw);

    if (["iptal", "vazgec", "sifirla", "kapat"].includes(n)) {
      db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
      const reply = "Bekleyen işlem iptal edildi.";
      addLog(db, "outgoing", reply, "cancelled");
      helpers.saveDb(db);
      return { reply, intent: "cancelled", data_changed: false };
    }

    let res;
    if (db.wa_session.pending_intent) {
      res = continueSession(db, helpers, raw, n);
    } else {
      res = dispatchNew(db, helpers, raw, n);
    }

    addLog(db, "outgoing", res.reply, res.intent, res.action_summary || "");
    helpers.saveDb(db);
    return res;
  }

  function continueSession(db, helpers, raw, n) {
    const sess = db.wa_session;
    const payload = sess.pending_payload || {};

    if (sess.pending_intent === "milk_amount") {
      return handleMilk(db, helpers, raw, n, payload);
    }
    if (sess.pending_intent === "calving_mother") {
      const mother = findAnimal(db, raw);
      if (!mother) {
        return {
          reply: "Bu isimde veya küpede anne hayvan bulamadım. Lütfen annenin adını (örn. Sarıkız) ya da küpe son 4 hanesini yazın.",
          intent: "calving_mother",
          awaiting_reply: true,
          data_changed: false,
        };
      }
      payload.mother_id = mother.id;
      return finalizeOrAskCalf(db, helpers, mother, raw, n, payload);
    }
    if (sess.pending_intent === "calving_calf") {
      const mother = db.animals.find((a) => a.id === payload.mother_id);
      if (!mother) {
        db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
        return { reply: "Anne kaydı bulunamadı.", intent: "error", data_changed: false };
      }
      return finalizeOrAskCalf(db, helpers, mother, raw, n, payload);
    }
    if (sess.pending_intent === "insemination_bull") {
      const animal = db.animals.find((a) => a.id === payload.animal_id);
      const bull = extractBull(raw) || raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 20);
      return saveInsemination(db, helpers, animal, bull, payload.event_date, false);
    }
    if (sess.pending_intent === "insemination_confirm") {
      const animal = db.animals.find((a) => a.id === payload.animal_id);
      if (["onay", "evet", "kaydet", "tamam"].includes(n)) {
        return saveInsemination(db, helpers, animal, payload.bull_code, payload.event_date, true);
      }
      const newBull = extractBull(raw) || raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 20);
      return saveInsemination(db, helpers, animal, newBull, payload.event_date, false);
    }
    if (sess.pending_intent === "feed_select") {
      return handleFeed(db, helpers, raw, n, payload);
    }
    db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    return { reply: "Oturum sıfırlandı.", intent: "reset", data_changed: false };
  }

  function dispatchNew(db, helpers, raw, n) {
    if (/(rapor|ozet|durum ne|haftalik|aylik)/.test(n) && !/(dogum|dogurdu|tohum|sut|yonca|silaj|yem)/.test(n)) {
      const period = n.includes("aylik") ? "monthly" : "weekly";
      return {
        reply: buildReport(db, helpers, period),
        intent: `report_${period}`,
        action_summary: `${period === "monthly" ? "Aylık" : "Haftalık"} rapor`,
        data_changed: false,
      };
    }
    if (/(dogum|dogurdu|buzagi oldu|yavru dog)/.test(n)) return handleCalving(db, helpers, raw, n);
    if (/(tohum|gebe|bos cikti|kizginlik|kuruya)/.test(n)) return handleRepro(db, helpers, raw, n);
    if (/(asi|tedavi|ilac|mastitis|mastit|arinma|antibiyotik|muayene)/.test(n)) return handleHealth(db, helpers, raw, n);
    if (/(yem|yonca|silaj|arpa|saman|stok)/.test(n)) return handleFeed(db, helpers, raw, n);
    if (/(sut|tank|litre|sabah|aksam)/.test(n)) return handleMilk(db, helpers, raw, n);

    return {
      reply: "🤖 Örnek komutlar:\n• `Sabah 68 akşam 62 litre süt`\n• `Sarıkız doğum yaptı`\n• `Fındık tohumlandı BOGA-HOL-950`\n• `Yonca 500 kg geldi`\n• `Karagöz mastitis 5 gün arınma`\n• `Haftalık rapor`",
      intent: "help",
      data_changed: false,
    };
  }

  function handleMilk(db, helpers, raw, n, payload = null) {
    const today = helpers.todayIso();
    const animal = findAnimal(db, raw);
    const mMatch = n.match(/sabah\s*[:=]?\s*(\d+(?:[.,]\d+)?)/);
    const eMatch = n.match(/aksam\s*[:=]?\s*(\d+(?:[.,]\d+)?)/);
    let morning = mMatch ? parseFloat(mMatch[1].replace(",", ".")) : 0;
    let evening = eMatch ? parseFloat(eMatch[1].replace(",", ".")) : 0;
    let total = 0;

    if (mMatch || eMatch) {
      total = Number((morning + evening).toFixed(2));
    } else {
      let cleaned = raw;
      if (animal) {
        cleaned = cleaned.replace(new RegExp(animal.ear_tag, "gi"), " ");
        cleaned = cleaned.replace(new RegExp(`\\b${animal.ear_tag.slice(-4)}\\b`, "g"), " ");
      }
      const nums = cleaned.match(/\b(\d+(?:[.,]\d+)?)\b/g);
      if (nums && nums.length) total = Number(parseFloat(nums[0].replace(",", ".")).toFixed(2));
    }

    if (total <= 0) {
      db.wa_session = {
        pending_intent: "milk_amount",
        missing_field: "liters",
        pending_payload: { animal_id: animal ? animal.id : null },
      };
      return {
        reply: "Bugünkü süt miktarını litre olarak yazar mısınız? (Örn: `Sabah 66 akşam 60`)",
        intent: "milk_amount",
        awaiting_reply: true,
        data_changed: false,
      };
    }

    db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    const targetId = animal ? animal.id : payload?.animal_id;
    if (targetId) {
      const a = db.animals.find((x) => x.id === targetId);
      db.nextId = (db.nextId || 200) + 1;
      db.milk_records.push({
        id: db.nextId,
        record_date: today,
        record_scope: "Bireysel",
        animal_id: a.id,
        morning_liters: morning,
        evening_liters: evening,
        total_liters: total,
        active_milking_count: 1,
        avg_per_animal: total,
      });
      helpers.recalculateAllScores(db);
      return {
        reply: `✅ *${a.ear_tag} (${a.name || "-"})* için ${total.toFixed(1)} L bireysel süt kaydı tabloya eklendi.`,
        intent: "milk_individual",
        action_summary: `${a.ear_tag}: ${total.toFixed(1)} L`,
        data_changed: true,
      };
    }

    const activeCount = db.animals.filter((a) => a.status === "Sağmal").length;
    const existing = db.milk_records.find((r) => r.record_scope === "Sürü Tank Toplamı" && r.record_date === today);
    let avgCow = activeCount > 0 ? Number((total / activeCount).toFixed(2)) : 0;
    if (existing) {
      if (mMatch && !eMatch) {
        evening = existing.evening_liters || 0;
        total = Number((morning + evening).toFixed(2));
      } else if (eMatch && !mMatch) {
        morning = existing.morning_liters || 0;
        total = Number((morning + evening).toFixed(2));
      }
      avgCow = activeCount > 0 ? Number((total / activeCount).toFixed(2)) : 0;
      existing.morning_liters = morning;
      existing.evening_liters = evening;
      existing.total_liters = total;
      existing.active_milking_count = activeCount;
      existing.avg_per_animal = avgCow;
    } else {
      db.nextId = (db.nextId || 200) + 1;
      db.milk_records.push({
        id: db.nextId,
        record_date: today,
        record_scope: "Sürü Tank Toplamı",
        animal_id: null,
        morning_liters: morning,
        evening_liters: evening,
        total_liters: total,
        active_milking_count: activeCount,
        avg_per_animal: avgCow,
      });
    }
    const anomaly = helpers.evaluateMilkAnomaly(db);
    const warnLine = anomaly ? `\n⚠️ *DİKKAT:* ${anomaly.message}` : "";
    return {
      reply: `✅ *Günlük Tank Sütü Kaydedildi (${today}):*\n• Toplam: *${total.toFixed(1)} L* (Sabah ${morning.toFixed(1)} L / Akşam ${evening.toFixed(1)} L)\n• Aktif Sağmal: ${activeCount} inek → Hayvan başı *${avgCow.toFixed(2)} L*${warnLine}`,
      intent: "milk_tank",
      action_summary: `Tank sütü: ${total.toFixed(1)} L`,
      data_changed: true,
    };
  }

  function handleCalving(db, helpers, raw, n) {
    const mother = findAnimal(db, raw);
    if (!mother) {
      db.wa_session = {
        pending_intent: "calving_mother",
        missing_field: "mother",
        pending_payload: { event_date: helpers.todayIso() },
      };
      return {
        reply: "🐄 Doğum kaydı için annenin adını veya küpe numarasını (son 4 hane olabilir) yazar mısınız?",
        intent: "calving_mother",
        awaiting_reply: true,
        data_changed: false,
      };
    }
    return finalizeOrAskCalf(db, helpers, mother, raw, n, { mother_id: mother.id, event_date: helpers.todayIso() });
  }

  function finalizeOrAskCalf(db, helpers, mother, raw, n, payload) {
    let gender = payload.gender;
    if (n.includes("erkek") || n.includes("tosun")) gender = "Erkek";
    else if (n.includes("disi") || n.includes("duve")) gender = "Dişi";

    let earTag = payload.calf_ear_tag;
    if (!earTag) {
      const ext = extractEarTag(raw);
      if (ext && ext.toUpperCase() !== mother.ear_tag.toUpperCase()) earTag = ext;
    }
    const calfName = payload.calf_name || extractCalfName(raw, mother);
    const hasIdentity = Boolean(earTag || calfName);

    if (!hasIdentity || !gender) {
      payload.gender = gender;
      payload.calf_ear_tag = earTag;
      payload.calf_name = calfName;
      db.wa_session = {
        pending_intent: "calving_calf",
        missing_field: "calf_identity",
        pending_payload: payload,
      };
      let prompt;
      if (!hasIdentity && !gender) {
        prompt = `🐄 *${mother.ear_tag} (${mother.name || "-"})* doğum yaptı!\nYeni doğan buzağının henüz küpe numarası yoksa lütfen yavruya bir **isim** ve **cinsiyetini (Dişi/Erkek)** yazın.\n_(Örn: \`Dişi, Pamuk\` veya küpesi varsa \`Erkek TR-35-001499\`)_`;
      } else if (!hasIdentity) {
        prompt = `🐄 *${mother.ear_tag}* için cinsiyet *${gender}* alındı. Buzağının küpe numarası yoksa lütfen yavruya bir **isim** koyun (Örn: \`Pamuk\`).`;
      } else {
        prompt = `🐄 *${mother.ear_tag}* buzağısı (${calfName || earTag}) için cinsiyet nedir? (\`Dişi\` veya \`Erkek\`)`;
      }
      return { reply: prompt, intent: "calving_calf", awaiting_reply: true, data_changed: false };
    }

    db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    const bDate = payload.event_date || helpers.todayIso();
    let finalTag = earTag || generateTempTag(db, mother, calfName);
    if (db.animals.some((a) => a.ear_tag === finalTag)) finalTag = generateTempTag(db, mother, calfName);

    mother.status = "Sağmal";
    db.nextId = (db.nextId || 200) + 1;
    const evId = db.nextId;
    db.reproduction_events.push({
      id: evId,
      animal_id: mother.id,
      event_type: "Doğum",
      event_date: bDate,
      bull_code: "",
      insemination_count: 1,
      result: "Gebe",
      notes: `WhatsApp (${db.wa_settings.group_name}) üzerinden kaydedildi.`,
    });

    db.nextId += 1;
    const calf = {
      id: db.nextId,
      ear_tag: finalTag,
      name: calfName || "",
      breed: mother.breed,
      gender,
      birth_date: bDate,
      status: "Buzağı",
      mother_ear_tag: mother.ear_tag,
      father_ear_tag: "",
      head_photo_path: "",
      side_photo_path: "",
      qr_code_data: `SURUTAKIP:ANIMAL:${finalTag}`,
      score_status: "Yeşil",
      created_at: helpers.todayIso(),
    };
    db.animals.push(calf);

    const sched = [
      ["Kolostrum İlk 2 Saat", 0],
      ["Boynuz Köreltme", 15],
      ["Sütten Kesme", 65],
    ];
    if (gender === "Dişi") sched.push(["İlk Tohumlama Hedefi", 435]);
    sched.forEach(([tt, off]) => {
      db.nextId += 1;
      db.automated_tasks.push({
        id: db.nextId,
        animal_id: calf.id,
        task_type: tt,
        due_date: helpers.addDays(bDate, off),
        is_completed: false,
        source_event_id: evId,
      });
    });
    helpers.recalculateAllScores(db);

    const noteTemp = earTag ? "" : " (geçici kod)";
    return {
      reply: `🎉 *Doğum ve Buzağı Kaydı Tamamlandı!*\n• Anne: *${mother.ear_tag} (${mother.name || "-"})* → Statü: \`Sağmal\`\n• Buzağı: *${calf.name || calf.ear_tag}* · No: \`${calf.ear_tag}\`${noteTemp} · ${calf.gender}\n• Otomatik ${sched.length} görev eklendi (⏰ İlk 2 Saat Kolostrum, +15g Boynuz, +65g Sütten Kesme).`,
      intent: "calving_completed",
      action_summary: `${mother.ear_tag} doğum → ${calf.ear_tag}`,
      data_changed: true,
    };
  }

  function saveInsemination(db, helpers, animal, bullCode, evDate, confirm) {
    if (!confirm) {
      const warn = helpers.checkInbreeding(db, animal, bullCode);
      if (warn.has_warning) {
        db.wa_session = {
          pending_intent: "insemination_confirm",
          missing_field: "confirm_inbreeding",
          pending_payload: { animal_id: animal.id, bull_code: bullCode, event_date: evDate },
        };
        return {
          reply: `⚠️ *${warn.message}*\nYine de kaydetmek için \`ONAY\` yazın veya farklı bir boğa kodu gönderin.`,
          intent: "insemination_confirm",
          awaiting_reply: true,
          data_changed: false,
        };
      }
    }
    db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    db.nextId = (db.nextId || 200) + 1;
    const evId = db.nextId;
    db.reproduction_events.push({
      id: evId,
      animal_id: animal.id,
      event_type: "Tohumlama",
      event_date: evDate,
      bull_code: bullCode,
      insemination_count: 1,
      result: "Beklemede",
      notes: `WhatsApp (${db.wa_settings.group_name}) üzerinden kaydedildi.`,
    });
    [
      ["21. Gün Kızgınlık Kontrolü", 21],
      ["Gebelik Muayenesi", 50],
      ["Kuruya Çıkarma", 223],
      ["Doğum Bölmesi Hazırlığı", 268],
      ["Tahmini Doğum", 283],
    ].forEach(([tt, off]) => {
      db.nextId += 1;
      db.automated_tasks.push({
        id: db.nextId,
        animal_id: animal.id,
        task_type: tt,
        due_date: helpers.addDays(evDate, off),
        is_completed: false,
        source_event_id: evId,
      });
    });
    helpers.recalculateAllScores(db);
    return {
      reply: `✅ *Tohumlama Kaydedildi:* ${animal.ear_tag} (${animal.name || "-"})\n• Boğa: \`${bullCode}\` · 5 aşamalı takvim otomatik eklendi.`,
      intent: "reproduction_insemination",
      action_summary: `${animal.ear_tag} tohumlama (${bullCode})`,
      data_changed: true,
    };
  }

  function handleRepro(db, helpers, raw, n) {
    const animal = findAnimal(db, raw);
    if (!animal) {
      return { reply: "Hayvanın adını veya küpe son 4 hanesini de yazın (Örn: `Fındık tohumlandı BOGA-HOL-950`).", intent: "repro_missing", data_changed: false };
    }
    const today = helpers.todayIso();
    if (n.includes("tohum")) {
      const bull = extractBull(raw);
      if (!bull) {
        db.wa_session = {
          pending_intent: "insemination_bull",
          missing_field: "bull_code",
          pending_payload: { animal_id: animal.id, event_date: today },
        };
        return { reply: `💉 *${animal.ear_tag}* için hangi boğa/tohum kodu kullanıldı?`, intent: "insemination_bull", awaiting_reply: true, data_changed: false };
      }
      return saveInsemination(db, helpers, animal, bull, today, false);
    }
    if (n.includes("kuruya")) {
      animal.status = "Kuru";
      db.nextId += 1;
      db.reproduction_events.push({ id: db.nextId, animal_id: animal.id, event_type: "Kuruya Çıkarma", event_date: today, bull_code: "", insemination_count: 1, result: "Gebe", notes: "WhatsApp kaydı." });
      return { reply: `✅ *${animal.ear_tag}* kuruya çıkarıldı (\`Kuru\`).`, intent: "reproduction_dryoff", action_summary: `${animal.ear_tag} → Kuru`, data_changed: true };
    }
    if (n.includes("gebe") || n.includes("bos")) {
      const resVal = n.includes("bos") ? "Boş" : "Gebe";
      if (resVal === "Gebe" && animal.status === "Düve") animal.status = "Gebe";
      db.nextId += 1;
      db.reproduction_events.push({ id: db.nextId, animal_id: animal.id, event_type: "Gebelik Muayenesi", event_date: today, bull_code: "", insemination_count: 1, result: resVal, notes: "WhatsApp kaydı." });
      helpers.recalculateAllScores(db);
      return { reply: `✅ *${animal.ear_tag}* gebelik muayenesi sonucu \`${resVal}\` kaydedildi.`, intent: "reproduction_pregnancy", action_summary: `${animal.ear_tag}: ${resVal}`, data_changed: true };
    }
    db.nextId += 1;
    db.reproduction_events.push({ id: db.nextId, animal_id: animal.id, event_type: "Kızgınlık", event_date: today, bull_code: "", insemination_count: 1, result: "Beklemede", notes: "WhatsApp kaydı." });
    return { reply: `✅ *${animal.ear_tag}* kızgınlık gözlemi eklendi.`, intent: "reproduction_estrus", action_summary: `${animal.ear_tag} kızgınlık`, data_changed: true };
  }

  function handleHealth(db, helpers, raw, n) {
    const animal = findAnimal(db, raw);
    if (!animal) {
      return { reply: "Sağlık kaydı için hayvan adını veya küpe numarasını yazın (Örn: `Karagöz mastitis 5 gün arınma`).", intent: "health_missing", data_changed: false };
    }
    let wMatch = n.match(/(\d+)\s*gun\s*(?:arinma|sut|yasak|bekle)?/) || n.match(/arinma\s*[:=]?\s*(\d+)/);
    const wDays = wMatch ? parseInt(wMatch[1], 10) : 0;
    const recType = n.includes("asi") ? "Aşı" : n.includes("muayene") ? "Muayene" : "Tedavi/İlaç";
    const today = helpers.todayIso();
    const wEnd = wDays > 0 ? helpers.addDays(today, wDays) : null;
    db.nextId += 1;
    db.health_records.push({
      id: db.nextId,
      animal_id: animal.id,
      record_type: recType,
      treatment_name: raw.slice(0, 110),
      treatment_date: today,
      withdrawal_days: wDays,
      withdrawal_end_date: wEnd,
      lesion_photo_path: "",
      notes: "WhatsApp üzerinden eklendi.",
    });
    helpers.recalculateAllScores(db);
    const warn = wDays > 0 ? `\n🚫 *SÜT ARINMA KİLİDİ:* ${animal.ear_tag} sütü ${wDays} gün (${wEnd} dahil) ana tanka dökülmemelidir!` : "";
    return { reply: `✅ *${animal.ear_tag} (${animal.name || "-"})* sağlık kaydı (${recType}) eklendi.${warn}`, intent: "health_record", action_summary: `${animal.ear_tag} ${recType}`, data_changed: true };
  }

  function handleFeed(db, helpers, raw, n, payload = null) {
    let matched = null;
    for (const f of db.feeds) {
      const words = norm(f.feed_name).split(/\s+/).filter((w) => w.length >= 3 && !["kuru", "yemi", "otu"].includes(w));
      if (words.some((w) => n.includes(w)) || n.includes(norm(f.feed_name))) {
        matched = f;
        break;
      }
    }
    const kgMatch = n.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilo|ton)?/);
    let amount = kgMatch ? parseFloat(kgMatch[1].replace(",", ".")) : payload?.amount;
    if (kgMatch && n.includes("ton")) amount *= 1000;

    if (!matched) {
      if (amount) {
        db.wa_session = {
          pending_intent: "feed_select",
          missing_field: "feed_name",
          pending_payload: { amount, raw_op: n },
        };
        return {
          reply: `🌾 ${amount} kg hangi yem için işlensin? (${db.feeds.map((f) => f.feed_name).join(", ")})`,
          intent: "feed_select",
          awaiting_reply: true,
          data_changed: false,
        };
      }
      return { reply: "🌾 Yem adı ve kg miktarını yazın (Örn: `Yonca 500 kg geldi`).", intent: "feed_help", data_changed: false };
    }

    db.wa_session = { pending_intent: null, missing_field: null, pending_payload: null };
    if (!amount || amount <= 0) {
      return { reply: `🌾 *${matched.feed_name}* stoğu: *${matched.current_stock_kg} kg* (~${matched.estimated_days_left} gün).`, intent: "feed_status", data_changed: false };
    }
    const op = payload?.raw_op || n;
    let action;
    if (op.includes("gunluk") || op.includes("tuketim")) {
      matched.daily_consumption_kg = amount;
      action = `günlük tüketim ${amount} kg`;
    } else if (/(geldi|ekle|alindi|\+)/.test(op)) {
      matched.current_stock_kg += amount;
      action = `+${amount} kg eklendi`;
    } else {
      matched.current_stock_kg = amount;
      action = `stok ${amount} kg güncellendi`;
    }
    matched.estimated_days_left = matched.daily_consumption_kg > 0 ? Number((matched.current_stock_kg / matched.daily_consumption_kg).toFixed(1)) : 999;
    const warn = matched.estimated_days_left <= 5 ? `\n⚠️ Stok ${matched.estimated_days_left} gün kaldı — sipariş zamanı!` : "";
    return {
      reply: `✅ *${matched.feed_name}* (${action}):\n• Güncel Stok: *${matched.current_stock_kg} kg* (~${matched.estimated_days_left} gün yeter)${warn}`,
      intent: "feed_updated",
      action_summary: `${matched.feed_name}: ${matched.current_stock_kg} kg`,
      data_changed: true,
    };
  }

  return { ensureWaStore, processMessage, buildReport, addLog };
})();
