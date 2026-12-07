/**
 * Sapanlı Sürü - Angry Birds Tarzı 2D Fizik Oyunu (Matter.js + HTML5 Canvas)
 */
const SlingshotGame = (() => {
  const PROGRESS_KEY = "sapanli_suru_progress_v1";
  const { WORLD_W, WORLD_H, GROUND_Y, SLING_X, SLING_Y, LEVELS, COW_META } =
    SlingshotLevels;

  const MAX_PULL = 128;
  const LAUNCH_POWER = 0.255;

  const BLOCK_SPECS = {
    hay: { density: 0.0011, restitution: 0.25, friction: 0.75, hp: 38, score: 100 },
    wood: { density: 0.0022, restitution: 0.2, friction: 0.65, hp: 85, score: 180 },
    stone: { density: 0.0048, restitution: 0.12, friction: 0.8, hp: 210, score: 320 },
    milk_churn: { density: 0.002, restitution: 0.25, friction: 0.6, hp: 30, score: 350 },
  };

  let canvas = null;
  let ctx = null;
  let engine = null;
  let rafId = null;
  let isOpen = false;

  // Görünüm ölçeği
  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  // Bölüm ve oyun durumu
  let currentLevelIdx = 0;
  let score = 0;
  let cowQueue = [];
  let slingCow = null;
  let flyingCows = [];
  let primaryFlyingCow = null;
  let abilityUsed = false;
  let blocks = [];
  let vets = [];
  let particles = [];
  let shockwaves = [];
  let floatTexts = [];
  let trailPoints = [];

  let isAiming = false;
  let pullPos = { x: SLING_X, y: SLING_Y };
  let levelStartMs = 0;
  let lastLaunchMs = 0;
  let levelOutcome = null; // null | "winning" | "won" | "lost"
  let winTimer = null;
  let shakeAmp = 0;
  let windmillAngle = 0;
  let cloudOffset = 0;

  // UI geri çağırımları
  let hudCallbacks = {};

  function loadProgress() {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { unlockedLevel: 1, totalHighScore: 0, levels: {} };
  }

  function saveProgress(prog) {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(prog));
  }

  function init(canvasEl, callbacks = {}) {
    canvas = canvasEl;
    ctx = canvas.getContext("2d");
    hudCallbacks = callbacks;
    bindInput();
    window.addEventListener("resize", resizeCanvas);
  }

  function open(levelNum = null) {
    isOpen = true;
    resizeCanvas();
    const prog = loadProgress();
    const targetLevel = levelNum || Math.min(prog.unlockedLevel || 1, LEVELS.length);
    loadLevel(targetLevel - 1);
    if (!rafId) loop();
  }

  function close() {
    isOpen = false;
    clearTimeout(winTimer);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (engine) {
      Matter.World.clear(engine.world, false);
      Matter.Engine.clear(engine);
      engine = null;
    }
  }

  function resizeCanvas() {
    if (!canvas) return;
    const parent = canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    canvas._cssW = w;
    canvas._cssH = h;
    canvas._dpr = dpr;

    viewScale = Math.min(w / WORLD_W, h / WORLD_H);
    viewOffsetX = (w - WORLD_W * viewScale) / 2;
    viewOffsetY = (h - WORLD_H * viewScale) / 2;
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - viewOffsetX) / viewScale,
      y: (sy - viewOffsetY) / viewScale,
    };
  }

  // =========================================================================
  // BÖLÜM KURULUMU
  // =========================================================================
  function loadLevel(idx) {
    clearTimeout(winTimer);
    currentLevelIdx = Math.max(0, Math.min(idx, LEVELS.length - 1));
    const lvl = LEVELS[currentLevelIdx];

    if (engine) {
      Matter.World.clear(engine.world, false);
      Matter.Engine.clear(engine);
    }

    engine = Matter.Engine.create({
      gravity: { x: 0, y: 1.0, scale: 0.001 },
      positionIterations: 8,
      velocityIterations: 6,
    });

    score = 0;
    cowQueue = [...lvl.cows];
    slingCow = null;
    flyingCows = [];
    primaryFlyingCow = null;
    abilityUsed = false;
    blocks = [];
    vets = [];
    particles = [];
    shockwaves = [];
    floatTexts = [];
    trailPoints = [];
    isAiming = false;
    pullPos = { x: SLING_X, y: SLING_Y };
    levelOutcome = null;
    levelStartMs = performance.now();
    lastLaunchMs = 0;
    shakeAmp = 0;

    // Zemin ve sol duvar
    const ground = Matter.Bodies.rectangle(WORLD_W / 2, GROUND_Y + 60, WORLD_W + 1600, 120, {
      isStatic: true,
      friction: 0.9,
      restitution: 0.15,
      label: "ground",
    });
    const leftWall = Matter.Bodies.rectangle(-80, WORLD_H / 2, 160, WORLD_H * 2, {
      isStatic: true,
      label: "wall",
    });
    Matter.Composite.add(engine.world, [ground, leftWall]);

    // Blokları ekle
    lvl.blocks.forEach((bSpec) => {
      const spec = BLOCK_SPECS[bSpec.type];
      const body = Matter.Bodies.rectangle(bSpec.x, bSpec.y, bSpec.w, bSpec.h, {
        density: spec.density,
        restitution: spec.restitution,
        friction: spec.friction,
        frictionAir: 0.008,
        label: "block",
      });
      body.gameData = {
        kind: "block",
        blockType: bSpec.type,
        w: bSpec.w,
        h: bSpec.h,
        hp: spec.hp,
        maxHp: spec.hp,
        score: spec.score,
      };
      blocks.push(body);
      Matter.Composite.add(engine.world, body);
    });

    // Veterinerleri ekle
    lvl.vets.forEach((vSpec) => {
      const body = Matter.Bodies.circle(vSpec.x, vSpec.y, vSpec.r, {
        density: 0.0018,
        restitution: 0.3,
        friction: 0.6,
        frictionAir: 0.01,
        label: "vet",
      });
      body.gameData = {
        kind: "vet",
        r: vSpec.r,
        hp: 26,
        maxHp: 26,
        score: 500,
      };
      vets.push(body);
      Matter.Composite.add(engine.world, body);
    });

    // Çarpışma dinleyicisi
    Matter.Events.on(engine, "collisionStart", handleCollisions);

    loadNextCowIntoSling();
    notifyHud();
    if (hudCallbacks.onLevelLoaded) hudCallbacks.onLevelLoaded(lvl);
  }

  function createCowBody(cowType, x, y, isStatic = true) {
    const meta = COW_META[cowType] || COW_META.holstein;
    const body = Matter.Bodies.circle(x, y, meta.radius, {
      isStatic,
      density: meta.density,
      restitution: meta.restitution,
      friction: 0.55,
      frictionAir: 0.004,
      collisionFilter: isStatic ? { mask: 0 } : { category: 0x0001, mask: 0xffffffff },
      label: "cow",
    });
    body.gameData = {
      kind: "cow",
      cowType,
      r: meta.radius,
      hasHit: false,
      isMiniClone: false,
    };
    return body;
  }

  function loadNextCowIntoSling() {
    if (!cowQueue.length) {
      slingCow = null;
      notifyHud();
      return;
    }
    const nextType = cowQueue.shift();
    slingCow = createCowBody(nextType, SLING_X, SLING_Y, true);
    pullPos = { x: SLING_X, y: SLING_Y };
    Matter.Composite.add(engine.world, slingCow);
    notifyHud();
  }

  // =========================================================================
  // ÇARPIŞMA, HASAR VE BASINÇLI SÜT GÜĞÜMÜ PATLAMASI
  // =========================================================================
  function handleCollisions(event) {
    if (performance.now() - levelStartMs < 550) return;

    event.pairs.forEach((pair) => {
      const a = pair.bodyA;
      const b = pair.bodyB;
      const relSpeed = Math.hypot(
        a.velocity.x - b.velocity.x,
        a.velocity.y - b.velocity.y
      );
      if (relSpeed < 2.1) return;

      if (a.gameData?.kind === "cow") a.gameData.hasHit = true;
      if (b.gameData?.kind === "cow") b.gameData.hasHit = true;

      applyPairDamage(a, b, relSpeed);
      applyPairDamage(b, a, relSpeed);
    });
  }

  function applyPairDamage(target, hitter, relSpeed) {
    const gd = target.gameData;
    if (!gd || (gd.kind !== "block" && gd.kind !== "vet")) return;

    let mult = 1.0;
    if (hitter.gameData?.kind === "cow") {
      const meta = COW_META[hitter.gameData.cowType] || COW_META.holstein;
      if (gd.blockType === "wood") mult = meta.woodMult;
      else if (gd.blockType === "stone") mult = meta.stoneMult;
      else if (gd.blockType === "hay") mult = meta.hayMult;
      else if (gd.kind === "vet") mult = 1.65;

      // Ağır Simental dikey dalış bonusu
      if (hitter.gameData.cowType === "heavy_simental" && hitter.velocity.y > 10) {
        mult *= 1.75;
      }
    } else if (hitter.label === "ground") {
      mult = gd.kind === "vet" ? 1.25 : 0.7;
    } else if (hitter.gameData?.kind === "block") {
      mult = 0.85;
    }

    const dmg = Math.max(0, (relSpeed - 1.9) * 5.2 * mult);
    if (dmg <= 1.2) return;

    gd.hp -= dmg;
    if (gd.kind === "block") {
      SlingshotAudio.playImpact(gd.blockType, relSpeed / 4);
      if (relSpeed > 4.0) {
        score += 20;
        notifyHud();
      }
    }

    if (gd.hp <= 0) {
      if (gd.kind === "block") {
        destroyBlock(target);
      } else if (gd.kind === "vet") {
        defeatVet(target);
      }
    }
  }

  function destroyBlock(body) {
    const idx = blocks.indexOf(body);
    if (idx === -1) return;
    blocks.splice(idx, 1);
    Matter.Composite.remove(engine.world, body);

    const gd = body.gameData;
    addScore(gd.score, body.position.x, body.position.y);

    if (gd.blockType === "milk_churn") {
      explodeChurn(body.position.x, body.position.y);
    } else {
      SlingshotAudio.playBreak(gd.blockType);
      spawnBreakParticles(gd.blockType, body.position.x, body.position.y);
    }
  }

  function explodeChurn(ex, ey) {
    const RADIUS = 240;
    SlingshotAudio.playExplosion();
    shakeAmp = 16;
    shockwaves.push({ x: ex, y: ey, r: 10, maxR: RADIUS, alpha: 1 });
    spawnBreakParticles("milk_churn", ex, ey);

    const affected = [...blocks, ...vets, ...flyingCows];
    affected.forEach((b) => {
      if (!b.position) return;
      const dx = b.position.x - ex;
      const dy = b.position.y - ey;
      const dist = Math.max(12, Math.hypot(dx, dy));
      if (dist > RADIUS) return;

      const falloff = 1 - dist / RADIUS;
      const forceMag = 0.18 * falloff * (b.mass || 1);
      Matter.Body.applyForce(b, b.position, {
        x: (dx / dist) * forceMag,
        y: ((dy / dist) - 0.35) * forceMag,
      });

      const gd = b.gameData;
      if (gd && (gd.kind === "block" || gd.kind === "vet")) {
        gd.hp -= 125 * falloff;
        if (gd.hp <= 0) {
          if (gd.kind === "block") destroyBlock(b);
          else defeatVet(b);
        }
      }
    });
  }

  function defeatVet(body) {
    const idx = vets.indexOf(body);
    if (idx === -1) return;
    vets.splice(idx, 1);
    Matter.Composite.remove(engine.world, body);
    SlingshotAudio.playVetDefeat();
    addScore(body.gameData.score, body.position.x, body.position.y);
    spawnBreakParticles("vet", body.position.x, body.position.y);
    checkWinOrLose();
  }

  function addScore(pts, wx, wy) {
    score += pts;
    floatTexts.push({
      text: `+${pts}`,
      x: wx,
      y: wy - 12,
      life: 1.0,
      color: pts >= 500 ? "#facc15" : "#ffffff",
    });
    notifyHud();
  }

  // =========================================================================
  // KONTROLLER: ÇEK-BIRAK SAPAN & HAVADA ÖZEL YETENEK
  // =========================================================================
  function bindInput() {
    canvas.addEventListener("pointerdown", (e) => {
      if (!isOpen || levelOutcome) return;
      const pt = screenToWorld(e.clientX, e.clientY);

      // Havada özel yetenek tetikleme
      if (primaryFlyingCow && !abilityUsed && !isAiming) {
        triggerSpecialAbility();
        return;
      }

      // Sapan tutuşu
      if (slingCow && Math.hypot(pt.x - SLING_X, pt.y - SLING_Y) <= 105) {
        isAiming = true;
        canvas.setPointerCapture(e.pointerId);
        updatePull(pt);
        SlingshotAudio.playStretch();
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!isAiming || !slingCow) return;
      const pt = screenToWorld(e.clientX, e.clientY);
      updatePull(pt);
    });

    const releaseHandler = (e) => {
      if (!isAiming || !slingCow) return;
      isAiming = false;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}

      const dx = SLING_X - pullPos.x;
      const dy = SLING_Y - pullPos.y;
      const pullDist = Math.hypot(dx, dy);

      if (pullDist < 18) {
        pullPos = { x: SLING_X, y: SLING_Y };
        Matter.Body.setPosition(slingCow, { x: SLING_X, y: SLING_Y });
        return;
      }

      launchSlingCow(dx * LAUNCH_POWER, dy * LAUNCH_POWER);
    };

    canvas.addEventListener("pointerup", releaseHandler);
    canvas.addEventListener("pointercancel", releaseHandler);
  }

  function updatePull(pt) {
    let dx = pt.x - SLING_X;
    let dy = pt.y - SLING_Y;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_PULL) {
      dx = (dx / dist) * MAX_PULL;
      dy = (dy / dist) * MAX_PULL;
    }
    // Zeminin altına çekilmesini engelle
    const targetY = Math.min(GROUND_Y - 28, SLING_Y + dy);
    pullPos = { x: SLING_X + dx, y: targetY };
    Matter.Body.setPosition(slingCow, pullPos);
  }

  function launchSlingCow(vx, vy) {
    const cow = slingCow;
    slingCow = null;

    Matter.Body.setStatic(cow, false);
    cow.collisionFilter = { category: 0x0001, mask: 0xffffffff };
    Matter.Body.setVelocity(cow, { x: vx, y: vy });
    Matter.Body.setAngularVelocity(cow, 0.06);

    flyingCows.push(cow);
    primaryFlyingCow = cow;
    abilityUsed = false;
    trailPoints = [];
    lastLaunchMs = performance.now();
    SlingshotAudio.playLaunch();
    notifyHud();
  }

  function triggerSpecialAbility() {
    const cow = primaryFlyingCow;
    if (!cow || abilityUsed) return;
    abilityUsed = true;

    const cType = cow.gameData.cowType;
    SlingshotAudio.playAbility(cType);

    if (cType === "jersey" || cType === "fast_calf") {
      const nvx = Math.max(cow.velocity.x * 2.15, 24);
      Matter.Body.setVelocity(cow, { x: nvx, y: cow.velocity.y * 0.55 });
      spawnAbilityBurst(cow.position.x, cow.position.y, "#38bdf8");
      floatTexts.push({ text: "JERSEY 2x HIZ!", x: cow.position.x, y: cow.position.y - 22, life: 0.9, color: "#38bdf8" });
    } else if (cType === "heavy_simental") {
      Matter.Body.setVelocity(cow, {
        x: cow.velocity.x * 0.2,
        y: Math.max(cow.velocity.y + 22, 26),
      });
      spawnAbilityBurst(cow.position.x, cow.position.y, "#f97316");
      floatTexts.push({ text: "SİMENTAL DALIŞ!", x: cow.position.x, y: cow.position.y - 22, life: 0.9, color: "#f97316" });
    } else if (cType === "montofon") {
      Matter.Body.setVelocity(cow, {
        x: Math.max(cow.velocity.x * 1.4, 17),
        y: Math.max(cow.velocity.y + 15, 16),
      });
      spawnAbilityBurst(cow.position.x, cow.position.y, "#d6d3d1");
      floatTexts.push({ text: "MONTOFON SEKME!", x: cow.position.x, y: cow.position.y - 22, life: 0.9, color: "#fef3c7" });
    } else if (cType === "triple_calves") {
      const baseVx = Math.max(cow.velocity.x, 12);
      const baseVy = cow.velocity.y;
      const speed = Math.hypot(baseVx, baseVy);
      const baseAng = Math.atan2(baseVy, baseVx);

      [-0.26, 0.26].forEach((angOff) => {
        const clone = createCowBody("triple_calves", cow.position.x, cow.position.y + angOff * 45, false);
        clone.gameData.r = 15;
        clone.gameData.isMiniClone = true;
        Matter.Body.scale(clone, 0.75, 0.75);
        Matter.Body.setVelocity(clone, {
          x: Math.cos(baseAng + angOff) * speed * 1.05,
          y: Math.sin(baseAng + angOff) * speed * 1.05,
        });
        Matter.Composite.add(engine.world, clone);
        flyingCows.push(clone);
      });
      spawnAbilityBurst(cow.position.x, cow.position.y, "#facc15");
      floatTexts.push({ text: "MELEZ ÜÇÜZLER!", x: cow.position.x, y: cow.position.y - 22, life: 0.9, color: "#fef08a" });
    } else {
      // Holstein: Süt Şok Dalgası (çevredeki saman ve ahşapları savurur)
      const WAVE_R = 165;
      shockwaves.push({ x: cow.position.x, y: cow.position.y, r: 12, maxR: WAVE_R, alpha: 0.9 });
      [...blocks, ...vets].forEach((b) => {
        const dx = b.position.x - cow.position.x;
        const dy = b.position.y - cow.position.y;
        const dist = Math.max(12, Math.hypot(dx, dy));
        if (dist > WAVE_R) return;
        const f = 1 - dist / WAVE_R;
        const mag = 0.08 * f * (b.mass || 1);
        Matter.Body.applyForce(b, b.position, { x: (dx / dist) * mag, y: (dy / dist) * mag });
        if (b.gameData && (b.gameData.kind === "block" || b.gameData.kind === "vet")) {
          b.gameData.hp -= 38 * f;
          if (b.gameData.hp <= 0) {
            if (b.gameData.kind === "block") destroyBlock(b);
            else defeatVet(b);
          }
        }
      });
      spawnAbilityBurst(cow.position.x, cow.position.y, "#ffffff");
      floatTexts.push({ text: "HOLSTEIN SÜT DALGASI!", x: cow.position.x, y: cow.position.y - 22, life: 0.9, color: "#ffffff" });
    }
  }

  // =========================================================================
  // PARÇACIKLAR & BÖLÜM SONU KONTROLÜ
  // =========================================================================
  function spawnBreakParticles(type, x, y) {
    const palette =
      type === "hay"
        ? ["#facc15", "#eab308", "#fef08a"]
        : type === "wood"
        ? ["#92400e", "#b45309", "#d97706"]
        : type === "stone"
        ? ["#6b7280", "#9ca3af", "#4b5563"]
        : type === "milk_churn"
        ? ["#ffffff", "#bae6fd", "#38bdf8"]
        : ["#facc15", "#ffffff", "#f43f5e"];

    const count = type === "milk_churn" ? 28 : 14;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2 + Math.random() * (type === "milk_churn" ? 11 : 6);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 2.5,
        size: 3 + Math.random() * 6,
        color: palette[i % palette.length],
        life: 1.0,
        rot: Math.random() * Math.PI,
        isStar: type === "vet",
      });
    }
  }

  function spawnAbilityBurst(x, y, color) {
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * 5.5,
        vy: Math.sin(ang) * 5.5,
        size: 5,
        color,
        life: 0.8,
        rot: 0,
        isStar: true,
      });
    }
  }

  function checkWinOrLose() {
    if (levelOutcome) return;

    if (vets.length === 0) {
      levelOutcome = "winning";
      // Tüm veterinerler düştüğünde 2 saniye beklenir
      winTimer = setTimeout(() => {
        if (!isOpen) return;
        levelOutcome = "won";
        const unusedCount = cowQueue.length + (slingCow ? 1 : 0);
        const unusedBonus = unusedCount * 1000;
        const finalScore = score + unusedBonus;
        score = finalScore;

        const lvl = LEVELS[currentLevelIdx];
        let stars = 1;
        if (finalScore >= lvl.starThresholds[2]) stars = 3;
        else if (finalScore >= lvl.starThresholds[1]) stars = 2;

        const prog = loadProgress();
        const prev = prog.levels[lvl.id] || { stars: 0, highScore: 0 };
        prog.levels[lvl.id] = {
          stars: Math.max(prev.stars, stars),
          highScore: Math.max(prev.highScore, finalScore),
        };
        prog.unlockedLevel = Math.min(
          LEVELS.length,
          Math.max(prog.unlockedLevel || 1, lvl.id + 1)
        );
        prog.totalHighScore = Object.values(prog.levels).reduce(
          (sum, item) => sum + (item.highScore || 0),
          0
        );
        saveProgress(prog);

        SlingshotAudio.playWin();
        notifyHud();
        if (hudCallbacks.onLevelEnd) {
          hudCallbacks.onLevelEnd({
            won: true,
            level: lvl,
            score: finalScore,
            unusedCount,
            unusedBonus,
            stars,
            hasNext: currentLevelIdx < LEVELS.length - 1,
          });
        }
      }, 2000);
      return;
    }
  }

  function stepShotLifecycle() {
    // Ekran dışı temizlik
    for (let i = vets.length - 1; i >= 0; i--) {
      const v = vets[i];
      if (v.position.x > WORLD_W + 80 || v.position.x < -80 || v.position.y > WORLD_H + 60) {
        defeatVet(v);
      }
    }
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      if (b.position.x > WORLD_W + 140 || b.position.y > WORLD_H + 100) {
        blocks.splice(i, 1);
        Matter.Composite.remove(engine.world, b);
        addScore(b.gameData.score, Math.min(WORLD_W - 60, b.position.x), GROUND_Y - 40);
      }
    }

    if (levelOutcome) return;

    // Sıradaki ineği yükleme veya kaybetme kontrolü
    if (!slingCow && primaryFlyingCow) {
      const elapsed = performance.now() - lastLaunchMs;
      const allSlow = flyingCows.every(
        (c) =>
          c.position.x > WORLD_W + 60 ||
          c.position.y > WORLD_H + 60 ||
          (Math.hypot(c.velocity.x, c.velocity.y) < 0.45 && elapsed > 900)
      );

      if (allSlow || elapsed > 5200) {
        primaryFlyingCow = null;
        if (cowQueue.length > 0) {
          loadNextCowIntoSling();
        } else if (vets.length > 0) {
          // Tüm atışlar bitti, hareketin durmasını bekle ve kaybetme ekranı aç
          const stillMoving = [...blocks, ...vets].some(
            (b) => Math.hypot(b.velocity.x, b.velocity.y) > 0.6
          );
          if (!stillMoving || elapsed > 6200) {
            levelOutcome = "lost";
            SlingshotAudio.playLose();
            if (hudCallbacks.onLevelEnd) {
              hudCallbacks.onLevelEnd({
                won: false,
                level: LEVELS[currentLevelIdx],
                score,
              });
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // DÖNGÜ VE ÇİZİM (CANLI 2D SANAT TARZI)
  // =========================================================================
  function loop() {
    if (!isOpen) return;

    Matter.Engine.update(engine, 1000 / 60);
    stepShotLifecycle();

    if (primaryFlyingCow && Math.hypot(primaryFlyingCow.velocity.x, primaryFlyingCow.velocity.y) > 2.5) {
      if (trailPoints.length === 0 || Math.hypot(
        primaryFlyingCow.position.x - trailPoints[trailPoints.length - 1].x,
        primaryFlyingCow.position.y - trailPoints[trailPoints.length - 1].y
      ) > 16) {
        trailPoints.push({ x: primaryFlyingCow.position.x, y: primaryFlyingCow.position.y });
        if (trailPoints.length > 35) trailPoints.shift();
      }
    }

    windmillAngle += 0.014;
    cloudOffset = (cloudOffset + 0.18) % (WORLD_W + 300);
    if (shakeAmp > 0) shakeAmp = Math.max(0, shakeAmp - 0.8);

    render();
    rafId = requestAnimationFrame(loop);
  }

  function render() {
    const cssW = canvas._cssW || window.innerWidth;
    const cssH = canvas._cssH || window.innerHeight;
    const dpr = canvas._dpr || 1;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Canlı Gökyüzü Gradyanı (tam kanvas)
    const sky = ctx.createLinearGradient(0, 0, 0, cssH);
    sky.addColorStop(0, "#38bdf8");
    sky.addColorStop(0.55, "#bae6fd");
    sky.addColorStop(1, "#e0f2fe");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cssW, cssH);

    // Dünya dönüşümü + ekran sarsıntısı
    const sx = (Math.random() - 0.5) * shakeAmp;
    const sy = (Math.random() - 0.5) * shakeAmp;
    ctx.translate(viewOffsetX + sx, viewOffsetY + sy);
    ctx.scale(viewScale, viewScale);

    // Güneş & Bulutlar
    ctx.fillStyle = "rgba(254, 240, 138, 0.9)";
    ctx.beginPath();
    ctx.arc(1180, 125, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    [160, 560, 960].forEach((cx, i) => {
      const x = ((cx + cloudOffset) % (WORLD_W + 240)) - 120;
      const y = 110 + (i % 2) * 55;
      ctx.beginPath();
      ctx.arc(x, y, 30, 0, Math.PI * 2);
      ctx.arc(x + 32, y - 10, 36, 0, Math.PI * 2);
      ctx.arc(x + 68, y, 28, 0, Math.PI * 2);
      ctx.fill();
    });

    // Uzak Tepeler & Yel Değirmeni Silüeti
    drawBackdropScenery();

    // Yeşil Zemin (tüm ekran altına uzanır)
    ctx.fillStyle = "#16a34a";
    ctx.fillRect(-1000, GROUND_Y, WORLD_W + 2000, 1000);
    ctx.fillStyle = "#4ade80";
    ctx.fillRect(-1000, GROUND_Y, WORLD_W + 2000, 18);

    // Sapan arka çatal & arka lastik
    drawSlingshotBack();

    // Kuyruk izi
    trailPoints.forEach((pt, idx) => {
      ctx.fillStyle = `rgba(255,255,255,${0.25 + (idx / trailPoints.length) * 0.5})`;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    // Parabolik nişangah önizlemesi
    if (isAiming && slingCow) {
      drawTrajectoryPreview();
    }

    // Bloklar
    blocks.forEach(drawBlock);

    // Veterinerler
    vets.forEach(drawVet);

    // Bekleyen sıra ikonları (sapanın solunda)
    cowQueue.forEach((cType, idx) => {
      drawCowGraphic(cType, 130 - idx * 44, GROUND_Y - 18, 0, 16, false);
    });

    // Sapandaki ve uçan inekler
    if (slingCow) {
      drawCowGraphic(slingCow.gameData.cowType, slingCow.position.x, slingCow.position.y, slingCow.angle, slingCow.gameData.r, true);
    }
    flyingCows.forEach((c) => {
      if (c.position.x > -100 && c.position.x < WORLD_W + 140 && c.position.y < WORLD_H + 100) {
        drawCowGraphic(c.gameData.cowType, c.position.x, c.position.y, c.angle, c.gameData.r, false);
      }
    });

    // Sapan ön çatal & ön lastik
    drawSlingshotFront();

    // Şok dalgaları
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      sw.r += 16;
      sw.alpha -= 0.055;
      if (sw.alpha <= 0) {
        shockwaves.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(255, 255, 255, ${sw.alpha})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Parçacıklar
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.25;
      p.life -= 0.025;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.isStar) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      }
      ctx.restore();
    }

    // Uçan puan yazıları
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const ft = floatTexts[i];
      ft.y -= 1.2;
      ft.life -= 0.02;
      if (ft.life <= 0) {
        floatTexts.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = ft.life;
      ctx.font = "900 24px sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 4;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawBackdropScenery() {
    // Uzak tepeler
    ctx.fillStyle = "#86efac";
    ctx.beginPath();
    ctx.moveTo(-400, GROUND_Y);
    ctx.quadraticCurveTo(220, 440, 680, GROUND_Y);
    ctx.quadraticCurveTo(1060, 460, 1750, GROUND_Y);
    ctx.fill();

    ctx.fillStyle = "#4ade80";
    ctx.beginPath();
    ctx.moveTo(-400, GROUND_Y);
    ctx.quadraticCurveTo(420, 510, 920, GROUND_Y);
    ctx.quadraticCurveTo(1260, 520, 1800, GROUND_Y);
    ctx.fill();

    // Yel Değirmeni Silüeti
    const wx = 480;
    const wy = GROUND_Y - 125;
    ctx.fillStyle = "rgba(15, 118, 110, 0.25)";
    ctx.beginPath();
    ctx.moveTo(wx - 22, GROUND_Y);
    ctx.lineTo(wx - 10, wy);
    ctx.lineTo(wx + 10, wy);
    ctx.lineTo(wx + 22, GROUND_Y);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(wx, wy + 8);
    ctx.rotate(windmillAngle);
    ctx.fillStyle = "rgba(15, 118, 110, 0.3)";
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillRect(-4, 0, 8, 56);
    }
    ctx.restore();
  }

  function drawSlingshotBack() {
    // Arka çatal kolu
    ctx.strokeStyle = "#5c2d0c";
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(SLING_X, GROUND_Y);
    ctx.lineTo(SLING_X, SLING_Y + 45);
    ctx.lineTo(SLING_X + 20, SLING_Y - 6);
    ctx.stroke();

    if (slingCow) {
      ctx.strokeStyle = "#3f2305";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(SLING_X + 20, SLING_Y - 4);
      ctx.lineTo(pullPos.x, pullPos.y);
      ctx.stroke();
    }
  }

  function drawSlingshotFront() {
    if (slingCow) {
      ctx.strokeStyle = "#522f0a";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(SLING_X - 18, SLING_Y);
      ctx.lineTo(pullPos.x, pullPos.y);
      ctx.stroke();
    }
    // Ön çatal kolu
    ctx.strokeStyle = "#78350f";
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(SLING_X, SLING_Y + 45);
    ctx.lineTo(SLING_X - 18, SLING_Y);
    ctx.stroke();
  }

  function drawTrajectoryPreview() {
    const dx = SLING_X - pullPos.x;
    const dy = SLING_Y - pullPos.y;
    if (Math.hypot(dx, dy) < 18) return;

    let x = pullPos.x;
    let y = pullPos.y;
    let vx = dx * LAUNCH_POWER;
    let vy = dy * LAUNCH_POWER;
    const g = 0.278; // Matter.js default step yerçekimi karşılığı

    for (let step = 1; step <= 42; step++) {
      vx *= 0.996;
      vy = (vy + g) * 0.996;
      x += vx;
      y += vy;
      if (y > GROUND_Y) break;
      if (step % 2 === 0) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
        ctx.strokeStyle = "rgba(15, 23, 42, 0.45)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  function drawBlock(b) {
    const gd = b.gameData;
    const dmgRatio = Math.max(0, gd.hp / gd.maxHp);
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);

    const hw = gd.w / 2;
    const hh = gd.h / 2;

    if (gd.blockType === "hay") {
      ctx.fillStyle = "#facc15";
      ctx.fillRect(-hw, -hh, gd.w, gd.h);
      ctx.strokeStyle = "#a16207";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-hw, -hh, gd.w, gd.h);
      // Saman dokusu & bağ ipi
      ctx.strokeStyle = "#ca8a04";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-hw + 8, -hh + 6);
      ctx.lineTo(hw - 8, hh - 6);
      ctx.moveTo(-hw + 12, 0);
      ctx.lineTo(hw - 12, 0);
      ctx.stroke();
    } else if (gd.blockType === "wood") {
      ctx.fillStyle = "#b45309";
      ctx.fillRect(-hw, -hh, gd.w, gd.h);
      ctx.strokeStyle = "#78350f";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-hw, -hh, gd.w, gd.h);
      ctx.strokeStyle = "#92400e";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-hw + 4, -hh + 6);
      ctx.lineTo(hw - 4, hh - 6);
      ctx.stroke();
    } else if (gd.blockType === "stone") {
      ctx.fillStyle = "#9ca3af";
      ctx.fillRect(-hw, -hh, gd.w, gd.h);
      ctx.strokeStyle = "#374151";
      ctx.lineWidth = 3;
      ctx.strokeRect(-hw, -hh, gd.w, gd.h);
      ctx.fillStyle = "#6b7280";
      ctx.fillRect(-hw + 4, -hh + 4, gd.w - 8, 5);
    } else if (gd.blockType === "milk_churn") {
      // Basınçlı süt güğümü
      ctx.fillStyle = "#e0f2fe";
      ctx.beginPath();
      ctx.roundRect(-hw, -hh + 8, gd.w, gd.h - 8, 6);
      ctx.fill();
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Kapak & basınç şeridi
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(-hw + 4, -hh, gd.w - 8, 9);
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(-hw + 2, -2, gd.w - 4, 8);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("!", 0, 5);
    }

    // Hasar çatlağı
    if (dmgRatio < 0.65) {
      ctx.strokeStyle = "rgba(17, 24, 39, 0.65)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.4, -hh * 0.3);
      ctx.lineTo(0, 0);
      ctx.lineTo(hw * 0.35, hh * 0.4);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawVet(v) {
    const r = v.gameData.r;
    ctx.save();
    ctx.translate(v.position.x, v.position.y);
    ctx.rotate(v.angle);

    // Beyaz önlük / gövde
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0f766e";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Yeşil kep / doktor aynası
    ctx.fillStyle = "#0f766e";
    ctx.beginPath();
    ctx.arc(0, -r * 0.42, r * 0.72, Math.PI, 0);
    ctx.fill();

    // Gözler
    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.arc(-6, -2, 2.8, 0, Math.PI * 2);
    ctx.arc(6, -2, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Bıyık / gülümseme
    ctx.strokeStyle = "#4b5563";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 5, 5, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();

    // Şırınga ikonu (sağ elde)
    ctx.save();
    ctx.translate(r * 0.78, 2);
    ctx.rotate(-0.45);
    ctx.fillStyle = "#bae6fd";
    ctx.fillRect(-3, -12, 6, 16);
    ctx.strokeStyle = "#0369a1";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-3, -12, 6, 16);
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(0, -20);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function drawCowGraphic(cowType, x, y, angle, r, showTag = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    let base = "#ffffff";
    let spot = "#18181b";
    let muzzle = "#fecdd3";
    if (cowType === "jersey" || cowType === "fast_calf") {
      base = "#d4a373";
      spot = "#7f5539";
      muzzle = "#f3d5b5";
    } else if (cowType === "heavy_simental") {
      base = "#fffbeb";
      spot = "#b45309";
      muzzle = "#fed7aa";
    } else if (cowType === "montofon") {
      base = "#8b7867";
      spot = "#5c4d42";
      muzzle = "#efe5dc";
    } else if (cowType === "triple_calves") {
      base = "#f5f5f4";
      spot = "#7c3aed";
      muzzle = "#fecdd3";
    }

    // Kulaklar
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.ellipse(-r * 0.85, -r * 0.35, r * 0.36, r * 0.2, -0.4, 0, Math.PI * 2);
    ctx.ellipse(r * 0.85, -r * 0.35, r * 0.36, r * 0.2, 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Gövde / kafa
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1f2937";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Leke
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.arc(-r * 0.38, -r * 0.32, r * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // Boynuz (Ağır Simental, Montofon & Holstein)
    if (cowType === "heavy_simental" || cowType === "holstein" || cowType === "montofon") {
      ctx.fillStyle = "#fef08a";
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, -r * 0.72);
      ctx.lineTo(-r * 0.8, -r * 1.15);
      ctx.lineTo(-r * 0.28, -r * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(r * 0.55, -r * 0.72);
      ctx.lineTo(r * 0.8, -r * 1.15);
      ctx.lineTo(r * 0.28, -r * 0.85);
      ctx.closePath();
      ctx.fill();
    }

    // Gözler
    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.arc(-r * 0.32, -r * 0.14, r * 0.14, 0, Math.PI * 2);
    ctx.arc(r * 0.32, -r * 0.14, r * 0.14, 0, Math.PI * 2);
    ctx.fill();

    // Burun
    ctx.fillStyle = muzzle;
    ctx.beginPath();
    ctx.ellipse(0, r * 0.36, r * 0.55, r * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#9a3412";
    ctx.beginPath();
    ctx.arc(-r * 0.2, r * 0.36, 2.3, 0, Math.PI * 2);
    ctx.arc(r * 0.2, r * 0.36, 2.3, 0, Math.PI * 2);
    ctx.fill();

    // Sarı küpe
    if (showTag) {
      ctx.fillStyle = "#facc15";
      ctx.fillRect(-r * 1.08, -r * 0.22, 10, 12);
    }

    ctx.restore();
  }

  function notifyHud() {
    if (!hudCallbacks.onHudUpdate) return;
    const lvl = LEVELS[currentLevelIdx];
    const prog = loadProgress();
    const lvlRecord = prog.levels[lvl.id]?.highScore || 0;
    const remaining = [
      ...(slingCow ? [slingCow.gameData.cowType] : []),
      ...cowQueue,
    ];
    hudCallbacks.onHudUpdate({
      level: lvl,
      score,
      levelHighScore: Math.max(score, lvlRecord),
      totalHighScore: prog.totalHighScore || 0,
      remainingCows: remaining,
      canUseAbility: Boolean(primaryFlyingCow && !abilityUsed),
      activeCowType: primaryFlyingCow ? primaryFlyingCow.gameData.cowType : slingCow ? slingCow.gameData.cowType : null,
      vetsLeft: vets.length,
    });
  }

  return {
    init,
    open,
    close,
    loadLevel,
    restartLevel: () => loadLevel(currentLevelIdx),
    nextLevel: () => loadLevel(currentLevelIdx + 1),
    getProgress: loadProgress,
    getLevels: () => LEVELS,
    getCowMeta: () => COW_META,
  };
})();
