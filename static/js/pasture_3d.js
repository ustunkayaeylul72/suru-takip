/**
 * Canlı 3D Sürü Çayırı & Sürü Bakım Mini Oyunu
 * (Three.js 3D + Çevrimdışı 2.5D Canvas Yedek Motoru)
 * - Kayıtlı hayvanları ırk, cinsiyet, yaş ve küpe numarasına göre 3D modellerle
 *   çimenlik bir çayırda gezdirir; buzağılar annelerinin yanında yürür.
 * - Normal modda hayvanlara tıklayınca bilgi kartı açılır.
 * - "Mini Oyun" modunda 60 saniyelik sürü bakım turu başlar: yem/su verme,
 *   sağmal inek sağma, arınma kilidindeki ineği tanka karıştırmama ve buzağı bakımı.
 */
const Pasture3D = (() => {
  const HIGH_SCORE_KEY = "suru_pasture_game_highscore_v1";

  let containerEl = null;
  let labelsEl = null;
  let onSelectCb = null;
  let onGameUpdateCb = null;
  let animalsData = [];
  let agents = [];
  let animId = null;
  let mode = null; // "three" | "canvas2d"

  // Three.js nesneleri
  let scene, camera, renderer, raycaster;
  let camAngle = 0.28;
  let camPitch = 0.45;
  let camDist = 17.5;
  let targetCamAngle = 0.28;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let movedDist = 0;
  let clockStart = performance.now();

  // Çayır içi interaktif objeler (Yemlik & Su Yalağı)
  let hayPileGroup = null;
  let waterSurfaceMesh = null;
  let haySpot = { x: -3.2, z: 3.0 };
  let waterSpot = { x: 3.4, z: 2.8 };
  let hayAttractTimer = 0;
  let waterAttractTimer = 0;

  // Mini Oyun Durumu
  const game = {
    active: false,
    score: 0,
    highScore: parseInt(localStorage.getItem(HIGH_SCORE_KEY) || "0", 10) || 0,
    combo: 1,
    timeLeft: 60,
    spawnTimer: 0,
    handledCount: 0,
    mistakes: 0,
  };

  // 2.5D Canvas yedek nesneleri
  let canvas2d = null;
  let ctx2d = null;

  function hashStr(str) {
    let h = 2166136261;
    const s = String(str || "TR");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function breedColors(breed) {
    const b = (breed || "").toLowerCase();
    if (b.includes("holstein")) return { base: 0xf8fafc, patch: 0x18181b, hexBase: "#f8fafc", hexPatch: "#18181b", muzzle: 0xfecdd3 };
    if (b.includes("simental")) return { base: 0xfffbeb, patch: 0xb45309, hexBase: "#fffbeb", hexPatch: "#b45309", muzzle: 0xfed7aa };
    if (b.includes("montofon")) return { base: 0x8b7867, patch: 0x5c4d42, hexBase: "#8b7867", hexPatch: "#5c4d42", muzzle: 0xe7d8c9 };
    if (b.includes("jersey")) return { base: 0xd4a373, patch: 0x7f5539, hexBase: "#d4a373", hexPatch: "#7f5539", muzzle: 0xf3d5b5 };
    return { base: 0xf3f4f6, patch: 0x78350f, hexBase: "#f3f4f6", hexPatch: "#78350f", muzzle: 0xfed7aa };
  }

  function scoreRingColor(animal) {
    if (animal.active_withdrawal) return 0xdc2626;
    if (animal.score_status === "Kırmızı") return 0xef4444;
    if (animal.score_status === "Sarı") return 0xf59e0b;
    return 0x22c55e;
  }

  function init(container, labelsContainer, onSelectAnimal, onGameUpdate) {
    containerEl = container;
    labelsEl = labelsContainer;
    onSelectCb = onSelectAnimal;
    onGameUpdateCb = onGameUpdate;

    if (typeof window.THREE !== "undefined") {
      try {
        initThreeScene();
        mode = "three";
        handleResize();
      } catch (_) {
        initCanvas2D();
        mode = "canvas2d";
      }
    } else {
      initCanvas2D();
      mode = "canvas2d";
    }

    bindInteractions();
    if (animalsData.length) syncAgents();
    emitGameUpdate();
    startLoop();
  }

  // =========================================================================
  // THREE.JS 3D ÇAYIR SAHNESİ & ÇİFTLİK DEKORLARI
  // =========================================================================
  function initThreeScene() {
    const T = window.THREE;
    scene = new T.Scene();
    scene.background = new T.Color(0xbbe7fe);
    scene.fog = new T.Fog(0xd5f2ff, 22, 58);

    const w = containerEl.clientWidth || window.innerWidth;
    const h = containerEl.clientHeight || window.innerHeight;
    camera = new T.PerspectiveCamera(44, w / h, 0.1, 100);

    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    containerEl.innerHTML = "";
    containerEl.appendChild(renderer.domElement);

    raycaster = new T.Raycaster();

    const hemi = new T.HemisphereLight(0xf0f9ff, 0x2e7d32, 0.82);
    scene.add(hemi);

    const sun = new T.DirectionalLight(0xfffbeb, 0.95);
    sun.position.set(16, 26, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    const d = 18;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    // Zemin: Zengin Yeşil Çayır
    const ground = new T.Mesh(
      new T.CircleGeometry(46, 48),
      new T.MeshLambertMaterial({ color: 0x4ade80 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // Çimen yamaları & kır çiçekleri
    const patchColors = [0x22c55e, 0x86efac, 0x16a34a];
    const flowerColors = [0xfef08a, 0xffffff, 0xfda4af];
    for (let i = 0; i < 48; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const rad = 1.2 + ((i * 5.7) % 15);
      const p = new T.Mesh(
        new T.CircleGeometry(0.9 + (i % 3) * 0.55, 12),
        new T.MeshLambertMaterial({ color: patchColors[i % patchColors.length] })
      );
      p.rotation.x = -Math.PI / 2;
      p.position.set(Math.cos(ang) * rad, 0.015 + (i % 3) * 0.002, Math.sin(ang) * rad);
      p.receiveShadow = true;
      scene.add(p);

      if (i % 2 === 0) {
        const fl = new T.Mesh(
          new T.CylinderGeometry(0.11, 0.06, 0.09, 6),
          new T.MeshLambertMaterial({ color: flowerColors[i % flowerColors.length] })
        );
        fl.position.set(Math.cos(ang + 0.3) * (rad * 0.85), 0.05, Math.sin(ang + 0.3) * (rad * 0.85));
        scene.add(fl);
      }
    }

    // Çayır Çitleri
    const fenceMat = new T.MeshLambertMaterial({ color: 0x92400e });
    const fenceRadius = 13.8;
    const fenceCount = 24;
    for (let i = 0; i < fenceCount; i++) {
      const a1 = (i / fenceCount) * Math.PI * 2;
      const a2 = ((i + 1) / fenceCount) * Math.PI * 2;
      const x1 = Math.cos(a1) * fenceRadius;
      const z1 = Math.sin(a1) * fenceRadius;
      const x2 = Math.cos(a2) * fenceRadius;
      const z2 = Math.sin(a2) * fenceRadius;

      const post = new T.Mesh(new T.BoxGeometry(0.18, 1.0, 0.18), fenceMat);
      post.position.set(x1, 0.5, z1);
      post.castShadow = true;
      scene.add(post);

      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      const rotY = Math.atan2(dx, dz);
      [0.4, 0.76].forEach((ry) => {
        const rail = new T.Mesh(new T.BoxGeometry(0.08, 0.08, segLen), fenceMat);
        rail.position.set((x1 + x2) / 2, ry, (z1 + z2) / 2);
        rail.rotation.y = rotY;
        rail.castShadow = true;
        scene.add(rail);
      });
    }

    // Saman Balyaları & Yemlik Alanı (Sol ön çayır)
    hayPileGroup = new T.Group();
    const hayMat = new T.MeshLambertMaterial({ color: 0xeab308 });
    const hayStripeMat = new T.MeshLambertMaterial({ color: 0xca8a04 });
    [
      [0, 0.35, 0, 0.2],
      [0.9, 0.35, 0.35, -0.35],
      [0.45, 0.95, 0.15, 0.1],
    ].forEach(([bx, by, bz, ry]) => {
      const bale = new T.Mesh(new T.BoxGeometry(0.85, 0.62, 0.65), hayMat);
      bale.position.set(bx, by, bz);
      bale.rotation.y = ry;
      bale.castShadow = true;
      hayPileGroup.add(bale);
    });
    const hayRing = new T.Mesh(new T.RingGeometry(1.1, 1.35, 20), hayStripeMat);
    hayRing.rotation.x = -Math.PI / 2;
    hayRing.position.set(0.4, 0.03, 0.15);
    hayPileGroup.add(hayRing);
    hayPileGroup.position.set(haySpot.x, 0, haySpot.z);
    scene.add(hayPileGroup);

    // Su Yalağı (Sağ ön çayır)
    const troughGroup = new T.Group();
    const woodMat = new T.MeshLambertMaterial({ color: 0x78350f });
    const outer = new T.Mesh(new T.BoxGeometry(1.9, 0.52, 0.95), woodMat);
    outer.position.y = 0.26;
    outer.castShadow = true;
    troughGroup.add(outer);
    waterSurfaceMesh = new T.Mesh(
      new T.BoxGeometry(1.68, 0.08, 0.74),
      new T.MeshLambertMaterial({ color: 0x38bdf8 })
    );
    waterSurfaceMesh.position.y = 0.51;
    troughGroup.add(waterSurfaceMesh);
    troughGroup.position.set(waterSpot.x, 0, waterSpot.z);
    troughGroup.rotation.y = -0.35;
    scene.add(troughGroup);

    buildBarnAndTrees(T);

    // Bulutlar
    const cloudMat = new T.MeshLambertMaterial({ color: 0xffffff });
    for (let i = 0; i < 6; i++) {
      const cg = new T.Group();
      for (let j = 0; j < 3; j++) {
        const puff = new T.Mesh(new T.SphereGeometry(1.2 - j * 0.2, 10, 8), cloudMat);
        puff.position.set((j - 1) * 1.1, j === 1 ? 0.35 : 0, 0);
        cg.add(puff);
      }
      cg.position.set(-18 + i * 7.5, 11 + (i % 2) * 1.8, -20 - (i % 3) * 3.5);
      scene.add(cg);
    }

    window.addEventListener("resize", handleResize);
  }

  function buildBarnAndTrees(T) {
    const barn = new T.Group();
    const wall = new T.Mesh(
      new T.BoxGeometry(5.8, 2.9, 4.2),
      new T.MeshLambertMaterial({ color: 0xdc2626 })
    );
    wall.position.y = 1.45;
    wall.castShadow = true;
    barn.add(wall);

    const roof = new T.Mesh(
      new T.ConeGeometry(4.4, 2.0, 4),
      new T.MeshLambertMaterial({ color: 0x78350f })
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 3.85;
    roof.castShadow = true;
    barn.add(roof);

    const door = new T.Mesh(
      new T.BoxGeometry(1.6, 1.9, 0.14),
      new T.MeshLambertMaterial({ color: 0xfef3c7 })
    );
    door.position.set(0, 0.95, 2.12);
    barn.add(door);

    barn.position.set(-8.5, 0, -14.5);
    barn.rotation.y = 0.42;
    scene.add(barn);

    const trunkMat = new T.MeshLambertMaterial({ color: 0x78350f });
    const leafMat = new T.MeshLambertMaterial({ color: 0x15803d });
    const treeCoords = [
      [10.5, -14],
      [15, -9],
      [-15, -9],
      [-14, 10],
      [14, 10],
      [3.5, -16],
    ];
    treeCoords.forEach(([tx, tz], idx) => {
      const tg = new T.Group();
      const trunk = new T.Mesh(new T.CylinderGeometry(0.24, 0.34, 1.9, 7), trunkMat);
      trunk.position.y = 0.95;
      trunk.castShadow = true;
      tg.add(trunk);
      const crown = new T.Mesh(new T.DodecahedronGeometry(1.45 + (idx % 2) * 0.3, 1), leafMat);
      crown.position.y = 2.7;
      crown.castShadow = true;
      tg.add(crown);
      tg.position.set(tx, 0, tz);
      scene.add(tg);
    });
  }

  function create3DCowMesh(animal) {
    const T = window.THREE;
    const pal = breedColors(animal.breed);
    const h = hashStr(animal.ear_tag);
    const isCalf = animal.status === "Buzağı";
    const isMale = animal.gender === "Erkek" || animal.status === "Besi";
    const scale = isCalf ? 0.62 : isMale ? 1.08 : 0.98;

    const root = new T.Group();
    root.scale.set(scale, scale, scale);

    const bodyMat = new T.MeshLambertMaterial({ color: pal.base });
    const patchMat = new T.MeshLambertMaterial({ color: pal.patch });
    const hoofMat = new T.MeshLambertMaterial({ color: 0x1f2937 });
    const hornMat = new T.MeshLambertMaterial({ color: 0xfef3c7 });
    const earTagMat = new T.MeshLambertMaterial({ color: 0xfacc15 });
    const muzzleMat = new T.MeshLambertMaterial({ color: pal.muzzle });

    const ring = new T.Mesh(
      new T.RingGeometry(0.75, 0.95, 24),
      new T.MeshBasicMaterial({
        color: scoreRingColor(animal),
        side: T.DoubleSide,
        transparent: true,
        opacity: animal.active_withdrawal ? 0.92 : 0.55,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    root.add(ring);

    const body = new T.Mesh(new T.BoxGeometry(0.95, 0.88, 1.65), bodyMat);
    body.position.set(0, 1.02, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    for (let i = 0; i < 3; i++) {
      const side = ((h >> (i * 2)) & 1) === 0 ? 1 : -1;
      const zOff = -0.45 + i * 0.44;
      const patch = new T.Mesh(new T.BoxGeometry(0.2, 0.5, 0.48), patchMat);
      patch.position.set(side * 0.42, 1.08 + (i % 2) * 0.08, zOff);
      patch.castShadow = true;
      root.add(patch);
    }
    const saddle = new T.Mesh(new T.BoxGeometry(0.98, 0.25, 0.52), patchMat);
    saddle.position.set(0, 1.38, ((h % 3) - 1) * 0.35);
    root.add(saddle);

    if (animal.status === "Sağmal") {
      const udder = new T.Mesh(new T.SphereGeometry(0.24, 10, 8), muzzleMat);
      udder.position.set(0, 0.56, -0.42);
      root.add(udder);
    }

    const headGroup = new T.Group();
    headGroup.position.set(0, 1.24, 0.92);

    const head = new T.Mesh(new T.BoxGeometry(0.62, 0.58, 0.66), bodyMat);
    head.position.set(0, 0, 0.12);
    head.castShadow = true;
    headGroup.add(head);

    const muzzle = new T.Mesh(new T.BoxGeometry(0.5, 0.28, 0.24), muzzleMat);
    muzzle.position.set(0, -0.14, 0.48);
    headGroup.add(muzzle);

    const eyeMat = new T.MeshBasicMaterial({ color: 0x111827 });
    [-0.22, 0.22].forEach((ex) => {
      const eye = new T.Mesh(new T.BoxGeometry(0.08, 0.09, 0.08), eyeMat);
      eye.position.set(ex, 0.1, 0.43);
      headGroup.add(eye);
    });

    [-0.4, 0.4].forEach((ex, idx) => {
      const ear = new T.Mesh(new T.BoxGeometry(0.26, 0.12, 0.16), patchMat);
      ear.position.set(ex, 0.18, 0.05);
      ear.rotation.z = idx === 0 ? 0.25 : -0.25;
      headGroup.add(ear);
      if (idx === 0) {
        const tag = new T.Mesh(new T.BoxGeometry(0.14, 0.16, 0.05), earTagMat);
        tag.position.set(ex - 0.04, 0.08, 0.1);
        headGroup.add(tag);
      }
    });

    if (!isCalf) {
      [-0.22, 0.22].forEach((hx, idx) => {
        const horn = new T.Mesh(new T.ConeGeometry(0.06, isMale ? 0.34 : 0.26, 6), hornMat);
        horn.position.set(hx, 0.36, 0.05);
        horn.rotation.z = idx === 0 ? 0.45 : -0.45;
        headGroup.add(horn);
      });
    }
    root.add(headGroup);

    const legs = [];
    [
      [-0.28, 0.56],
      [0.28, 0.56],
      [-0.28, -0.56],
      [0.28, -0.56],
    ].forEach(([lx, lz]) => {
      const legPivot = new T.Group();
      legPivot.position.set(lx, 0.62, lz);
      const legMesh = new T.Mesh(new T.BoxGeometry(0.22, 0.56, 0.22), bodyMat);
      legMesh.position.y = -0.28;
      legMesh.castShadow = true;
      legPivot.add(legMesh);

      const hoof = new T.Mesh(new T.BoxGeometry(0.23, 0.1, 0.24), hoofMat);
      hoof.position.y = -0.57;
      legPivot.add(hoof);

      root.add(legPivot);
      legs.push(legPivot);
    });

    const tailPivot = new T.Group();
    tailPivot.position.set(0, 1.25, -0.84);
    const tailMesh = new T.Mesh(new T.BoxGeometry(0.09, 0.65, 0.09), patchMat);
    tailMesh.position.y = -0.32;
    tailPivot.add(tailMesh);
    root.add(tailPivot);

    root.traverse((obj) => {
      if (obj.isMesh) obj.userData.animalId = animal.id;
    });

    return { root, headGroup, legs, tailPivot, ring };
  }

  function initCanvas2D() {
    canvas2d = document.createElement("canvas");
    canvas2d.style.width = "100%";
    canvas2d.style.height = "100%";
    canvas2d.style.display = "block";
    containerEl.innerHTML = "";
    containerEl.appendChild(canvas2d);
    ctx2d = canvas2d.getContext("2d");
    handleResize();
    window.addEventListener("resize", handleResize);
  }

  function handleResize() {
    if (!containerEl) return;
    const w = containerEl.clientWidth || window.innerWidth;
    const h = containerEl.clientHeight || window.innerHeight;
    const isFull = document.body.classList.contains("pasture-fullscreen");
    if (mode === "three" && renderer && camera) {
      camera.aspect = w / h;
      if (isFull) {
        camera.clearViewOffset();
      } else {
        // Sürüyü Ana Ekranın üstündeki çayır kutusunun tam ortasına hizala
        camera.setViewOffset(w, h, 0, Math.round(h * 0.22), w, h);
      }
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    } else if (canvas2d) {
      canvas2d.width = w;
      canvas2d.height = h;
    }
  }

  // =========================================================================
  // SÜRÜ AJANLARI & ANNE-YAVRU TAKİBİ
  // =========================================================================
  function setAnimals(list) {
    animalsData = Array.isArray(list) ? list : [];
    if (mode) syncAgents();
  }

  function syncAgents() {
    const existingById = new Map(agents.map((ag) => [ag.animal.id, ag]));
    const nextAgents = [];

    if (mode === "three") {
      agents.forEach((ag) => {
        if (!animalsData.some((a) => a.id === ag.animal.id)) {
          scene.remove(ag.mesh.root);
        }
      });
    }

    const earTagToId = new Map(
      animalsData.map((a) => [(a.ear_tag || "").trim().toUpperCase(), a.id])
    );

    animalsData.forEach((animal, idx) => {
      const prev = existingById.get(animal.id);
      const motherKey = (animal.mother_ear_tag || "").trim().toUpperCase();
      const motherId =
        (animal.status === "Buzağı" || (animal.age_months !== undefined && animal.age_months < 6)) &&
        motherKey &&
        earTagToId.has(motherKey)
          ? earTagToId.get(motherKey)
          : null;

      if (prev) {
        prev.animal = animal;
        prev.motherId = motherId;
        if (mode === "three" && prev.mesh) {
          prev.mesh.ring.material.color.setHex(scoreRingColor(animal));
        }
        nextAgents.push(prev);
        return;
      }

      const h = hashStr(animal.ear_tag);
      const ang = ((idx + 1) * 1.95) % (Math.PI * 2);
      const rad = 1.0 + ((h % 100) / 100) * 4.4;
      const x = Math.cos(ang) * rad;
      const z = 1.2 + Math.sin(ang) * rad * 0.78;

      const ag = {
        animal,
        motherId,
        x,
        z,
        vx: 0,
        vz: 0,
        rotY: ang,
        targetX: x + (Math.random() - 0.5) * 4.5,
        targetZ: z + (Math.random() - 0.5) * 4.5,
        grazeTimer: Math.random() * 4,
        isGrazing: false,
        walkPhase: Math.random() * Math.PI * 2,
        calfOffsetAngle: (idx % 2 === 0 ? 1 : -1) * 1.15,
        taskBubble: null, // Oyun modu görevi: { type, icon, label, ttl }
        mesh: mode === "three" ? create3DCowMesh(animal) : null,
      };

      if (mode === "three" && ag.mesh) {
        ag.mesh.root.position.set(ag.x, 0, ag.z);
        scene.add(ag.mesh.root);
      }
      nextAgents.push(ag);
    });

    agents = nextAgents;
    rebuildLabelElements();
  }

  function rebuildLabelElements() {
    if (!labelsEl) return;
    labelsEl.innerHTML = "";
    agents.forEach((ag) => {
      const a = ag.animal;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleAgentClick(ag, e.clientX, e.clientY);
      });
      labelsEl.appendChild(btn);
      ag.labelEl = btn;
      updateSingleLabelVisual(ag);
    });
  }

  function updateSingleLabelVisual(ag) {
    if (!ag.labelEl) return;
    const a = ag.animal;
    const last4 = (a.ear_tag || "").slice(-4);
    const tb = game.active ? ag.taskBubble : null;

    if (tb) {
      ag.labelEl.className = "pasture-label game-bubble" + (tb.type === "withdrawal" ? " is-locked" : "");
      ag.labelEl.innerHTML = `<span class="bubble-icon">${tb.icon}</span> <strong>${escapeLbl(last4)}</strong> ${escapeLbl(tb.label)}`;
      return;
    }

    ag.labelEl.className = "pasture-label" + (a.active_withdrawal ? " is-locked" : "");
    const icon = ag.motherId || a.status === "Buzağı" ? "&#128046;" : "";
    ag.labelEl.innerHTML = `${icon ? icon + " " : ""}<strong>${escapeLbl(last4)}</strong>${a.name ? " " + escapeLbl(a.name) : ""}`;
  }

  function escapeLbl(s) {
    return String(s || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  // =========================================================================
  // MİNİ OYUN MOTORU ("ÇAYIR KAHRAMANI")
  // =========================================================================
  function emitGameUpdate(eventMsg = "") {
    if (onGameUpdateCb) {
      onGameUpdateCb({ ...game, eventMsg });
    }
  }

  function startGame() {
    game.active = true;
    game.score = 0;
    game.combo = 1;
    game.timeLeft = 60;
    game.spawnTimer = 0.5;
    game.handledCount = 0;
    game.mistakes = 0;
    agents.forEach((ag) => {
      ag.taskBubble = null;
      updateSingleLabelVisual(ag);
    });
    spawnGameTask();
    spawnGameTask();
    emitGameUpdate("Oyun başladı! İhtiyaç balonlarına veya Yem/Su butonlarına dokunun.");
  }

  function stopGame(reason = "") {
    const wasActive = game.active;
    game.active = false;
    agents.forEach((ag) => {
      ag.taskBubble = null;
      updateSingleLabelVisual(ag);
    });
    if (wasActive && game.score > game.highScore) {
      game.highScore = game.score;
      localStorage.setItem(HIGH_SCORE_KEY, String(game.highScore));
    }
    emitGameUpdate(reason || (wasActive ? `Tur bitti! Skorunuz: ${game.score}` : ""));
  }

  function spawnGameTask() {
    if (!game.active || !agents.length) return;
    const idle = agents.filter((ag) => !ag.taskBubble);
    if (!idle.length) return;
    const ag = idle[Math.floor(Math.random() * idle.length)];
    const a = ag.animal;

    let task;
    if (a.active_withdrawal) {
      task = { type: "withdrawal", icon: "🚫", label: "Arınma Ayır!", ttl: 9.0 };
    } else if (a.status === "Buzağı") {
      task = { type: "calf", icon: "🍼", label: "Buzağı Bakımı", ttl: 10.0 };
    } else if (a.status === "Sağmal" && Math.random() < 0.45) {
      task = { type: "milk", icon: "🥛", label: "Sağım", ttl: 9.0 };
    } else if (Math.random() < 0.5) {
      task = { type: "hay", icon: "🌾", label: "Acıktı", ttl: 11.0 };
    } else {
      task = { type: "water", icon: "💧", label: "Susadı", ttl: 11.0 };
    }

    ag.taskBubble = task;
    updateSingleLabelVisual(ag);
  }

  function spawnFloatText(text, x, y, isGood = true) {
    const el = document.createElement("div");
    el.className = "game-float-score" + (isGood ? "" : " bad");
    el.textContent = text;
    el.style.left = `${x || window.innerWidth / 2}px`;
    el.style.top = `${y || 180}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  function handleAgentClick(ag, clientX, clientY) {
    if (!game.active) {
      if (onSelectCb) onSelectCb(ag.animal);
      return;
    }

    const tb = ag.taskBubble;
    if (!tb) {
      // Arınma kilidinde olmayan hayvana boş dokununca bilgi yerine kısa ipucu
      spawnFloatText("Görev yok", clientX, clientY, true);
      return;
    }

    let pts = 0;
    let msg = "";
    if (tb.type === "withdrawal") {
      pts = 30 * game.combo;
      msg = `${ag.animal.ear_tag} tanktan ayrıldı! (+${pts})`;
    } else if (tb.type === "milk") {
      pts = 20 * game.combo;
      msg = `${ag.animal.name || ag.animal.ear_tag} sağıldı! (+${pts})`;
    } else if (tb.type === "calf") {
      pts = 25 * game.combo;
      msg = `${ag.animal.name || ag.animal.ear_tag} beslendi! (+${pts})`;
    } else if (tb.type === "hay") {
      pts = 15 * game.combo;
      ag.targetX = haySpot.x + (Math.random() - 0.5) * 2;
      ag.targetZ = haySpot.z + (Math.random() - 0.5) * 2;
      ag.isGrazing = false;
      msg = `Yonca verildi! (+${pts})`;
    } else if (tb.type === "water") {
      pts = 15 * game.combo;
      ag.targetX = waterSpot.x + (Math.random() - 0.5) * 2;
      ag.targetZ = waterSpot.z + (Math.random() - 0.5) * 2;
      ag.isGrazing = false;
      msg = `Su içirildi! (+${pts})`;
    }

    game.score += pts;
    game.handledCount += 1;
    game.combo = Math.min(4, game.combo + 1);
    if (game.score > game.highScore) {
      game.highScore = game.score;
      localStorage.setItem(HIGH_SCORE_KEY, String(game.highScore));
    }

    ag.taskBubble = null;
    updateSingleLabelVisual(ag);
    spawnFloatText(`+${pts}`, clientX, clientY, true);
    emitGameUpdate(msg);
  }

  function dropHay() {
    hayAttractTimer = 4.0;
    let helped = 0;
    agents.forEach((ag, idx) => {
      if (ag.motherId) return;
      const shouldEat = (game.active && ag.taskBubble?.type === "hay") || idx % 2 === 0;
      if (shouldEat) {
        ag.isGrazing = false;
        ag.grazeTimer = 4.5;
        ag.targetX = haySpot.x + (Math.random() - 0.5) * 2.6;
        ag.targetZ = haySpot.z + (Math.random() - 0.5) * 2.6;
      }
      if (game.active && ag.taskBubble?.type === "hay") {
        const pts = 20 * game.combo;
        game.score += pts;
        game.handledCount += 1;
        ag.taskBubble = null;
        updateSingleLabelVisual(ag);
        helped += 1;
      }
    });
    if (game.active) {
      if (helped > 0) {
        game.combo = Math.min(4, game.combo + 1);
        emitGameUpdate(`Saman balyası açıldı! ${helped} aç inek doyuruldu.`);
      } else {
        emitGameUpdate("Saman balyası bırakıldı — inekler yemliğe geliyor.");
      }
    } else {
      emitGameUpdate("Saman balyası açıldı — sürü yemliğe yöneliyor.");
    }
  }

  function refillWater() {
    waterAttractTimer = 4.0;
    let helped = 0;
    agents.forEach((ag, idx) => {
      if (ag.motherId) return;
      const shouldDrink = (game.active && ag.taskBubble?.type === "water") || idx % 2 === 1;
      if (shouldDrink) {
        ag.isGrazing = false;
        ag.grazeTimer = 4.5;
        ag.targetX = waterSpot.x + (Math.random() - 0.5) * 2.4;
        ag.targetZ = waterSpot.z + (Math.random() - 0.5) * 2.4;
      }
      if (game.active && ag.taskBubble?.type === "water") {
        const pts = 20 * game.combo;
        game.score += pts;
        game.handledCount += 1;
        ag.taskBubble = null;
        updateSingleLabelVisual(ag);
        helped += 1;
      }
    });
    if (game.active) {
      if (helped > 0) {
        game.combo = Math.min(4, game.combo + 1);
        emitGameUpdate(`Su yalağı doldu! ${helped} hayvan su içti.`);
      } else {
        emitGameUpdate("Su yalağı tazelendi — sürü suya yöneliyor.");
      }
    } else {
      emitGameUpdate("Su yalağı tazelendi — sürü suya yöneliyor.");
    }
  }

  // =========================================================================
  // SİMÜLASYON & ANİMASYON DÖNGÜSÜ
  // =========================================================================
  function updateSimulation(dt, nowSec) {
    const byId = new Map(agents.map((ag) => [ag.animal.id, ag]));
    const fenceLimit = 11.2;

    if (hayAttractTimer > 0) hayAttractTimer = Math.max(0, hayAttractTimer - dt);
    if (waterAttractTimer > 0) waterAttractTimer = Math.max(0, waterAttractTimer - dt);

    // Oyun zamanlayıcısı ve görev üretimi
    if (game.active) {
      const prevSec = Math.ceil(game.timeLeft);
      game.timeLeft = Math.max(0, game.timeLeft - dt);
      const nextSec = Math.ceil(game.timeLeft);
      game.spawnTimer -= dt;

      if (game.spawnTimer <= 0) {
        spawnGameTask();
        game.spawnTimer = 2.6;
      }

      let changed = prevSec !== nextSec;
      agents.forEach((ag) => {
        if (!ag.taskBubble) return;
        ag.taskBubble.ttl -= dt;
        if (ag.taskBubble.ttl <= 0) {
          if (ag.taskBubble.type === "withdrawal") {
            game.score = Math.max(0, game.score - 15);
            game.mistakes += 1;
          }
          game.combo = 1;
          ag.taskBubble = null;
          updateSingleLabelVisual(ag);
          changed = true;
        }
      });

      if (game.timeLeft <= 0) {
        stopGame(`Süre doldu! Skorunuz: ${game.score} (Rekor: ${Math.max(game.score, game.highScore)})`);
      } else if (changed) {
        emitGameUpdate();
      }
    }

    // 1. Yetişkin hayvanlar
    agents.forEach((ag) => {
      if (ag.motherId && byId.has(ag.motherId)) return;

      ag.grazeTimer -= dt;
      if (ag.grazeTimer <= 0) {
        ag.isGrazing = !ag.isGrazing;
        ag.grazeTimer = ag.isGrazing ? 2.4 + Math.random() * 3.0 : 3.2 + Math.random() * 4.5;
        if (!ag.isGrazing) {
          const ang = Math.random() * Math.PI * 2;
          const rad = 0.8 + Math.random() * 5.2;
          ag.targetX = Math.cos(ang) * rad;
          ag.targetZ = 1.0 + Math.sin(ang) * rad * 0.78;
        }
      }

      const dx = ag.targetX - ag.x;
      const dz = ag.targetZ - ag.z;
      const dist = Math.hypot(dx, dz);

      if (!ag.isGrazing && dist > 0.35) {
        const speed = ag.animal.status === "Buzağı" ? 1.55 : 1.25;
        ag.vx = (dx / dist) * speed;
        ag.vz = (dz / dist) * speed;
        ag.x += ag.vx * dt;
        ag.z += ag.vz * dt;
        ag.rotY = Math.atan2(ag.vx, ag.vz);
        ag.walkPhase += dt * speed * 5.8;
      } else {
        ag.vx = 0;
        ag.vz = 0;
      }

      const r = Math.hypot(ag.x, ag.z);
      if (r > fenceLimit) {
        ag.x = (ag.x / r) * fenceLimit;
        ag.z = (ag.z / r) * fenceLimit;
      }
    });

    // 2. Yavrular (Buzağılar) anneleriyle gezer
    agents.forEach((ag) => {
      if (!ag.motherId || !byId.has(ag.motherId)) return;
      const mom = byId.get(ag.motherId);
      const followAngle = mom.rotY + Math.PI + ag.calfOffsetAngle * 0.55;
      const desiredX = mom.x + Math.sin(followAngle) * 1.45;
      const desiredZ = mom.z + Math.cos(followAngle) * 1.45;

      const dx = desiredX - ag.x;
      const dz = desiredZ - ag.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.28) {
        const speed = Math.min(2.4, 0.95 + dist * 0.9);
        ag.vx = (dx / dist) * speed;
        ag.vz = (dz / dist) * speed;
        ag.x += ag.vx * dt;
        ag.z += ag.vz * dt;
        ag.rotY = Math.atan2(ag.vx, ag.vz);
        ag.walkPhase += dt * speed * 6.5;
        ag.isGrazing = false;
      } else {
        ag.vx = 0;
        ag.vz = 0;
        ag.isGrazing = mom.isGrazing;
        ag.rotY = mom.rotY;
      }
    });

    // 3. Sahne render
    if (mode === "three") {
      agents.forEach((ag) => {
        if (!ag.mesh) return;
        const { root, headGroup, legs, tailPivot, ring } = ag.mesh;
        root.position.set(ag.x, 0, ag.z);
        root.rotation.y = ag.rotY;

        const moving = Math.hypot(ag.vx, ag.vz) > 0.08;
        const swing = moving ? Math.sin(ag.walkPhase) * 0.44 : 0;
        legs[0].rotation.x = swing;
        legs[3].rotation.x = swing;
        legs[1].rotation.x = -swing;
        legs[2].rotation.x = -swing;

        const targetPitch = ag.isGrazing ? 0.62 + Math.sin(nowSec * 3.5) * 0.08 : Math.sin(ag.walkPhase * 0.5) * 0.05;
        headGroup.rotation.x += (targetPitch - headGroup.rotation.x) * Math.min(1, dt * 6);
        tailPivot.rotation.z = Math.sin(nowSec * 3.2 + ag.animal.id) * 0.25;

        if (ag.animal.active_withdrawal || ag.taskBubble) {
          ring.material.opacity = 0.55 + Math.abs(Math.sin(nowSec * 4.5)) * 0.45;
        }
      });

      if (hayPileGroup) {
        const s = hayAttractTimer > 0 ? 1 + Math.sin(nowSec * 8) * 0.08 : 1;
        hayPileGroup.scale.set(s, s, s);
      }
      if (waterSurfaceMesh) {
        waterSurfaceMesh.material.color.setHex(waterAttractTimer > 0 ? 0x0ea5e9 : 0x38bdf8);
      }

      if (!isDragging) targetCamAngle += dt * 0.03;
      camAngle += (targetCamAngle - camAngle) * Math.min(1, dt * 5);
      camera.position.set(
        Math.sin(camAngle) * camDist,
        camDist * camPitch,
        Math.cos(camAngle) * camDist
      );
      camera.lookAt(0, 0.5, 1.5);
      renderer.render(scene, camera);
      updateFloatingLabels3D();
    } else if (mode === "canvas2d") {
      renderCanvas2D(nowSec);
    }
  }

  function updateFloatingLabels3D() {
    if (!labelsEl || !camera || !containerEl) return;
    const w = containerEl.clientWidth;
    const h = containerEl.clientHeight;
    const v = new window.THREE.Vector3();

    const isFull = document.body.classList.contains("pasture-fullscreen");
    const stageEl = !isFull ? document.getElementById("pastureStageWindow") : null;
    const stageRect = stageEl ? stageEl.getBoundingClientRect() : null;

    agents.forEach((ag) => {
      if (!ag.labelEl) return;
      const yTop = ag.animal.status === "Buzağı" ? 1.45 : 2.15;
      v.set(ag.x, yTop, ag.z).project(camera);
      if (v.z > 1) {
        ag.labelEl.style.display = "none";
        return;
      }
      const px = (v.x * 0.5 + 0.5) * w;
      const py = (-v.y * 0.5 + 0.5) * h;

      if (stageRect && (py < stageRect.top + 48 || py > stageRect.bottom - 42 || px < stageRect.left + 20 || px > stageRect.right - 20)) {
        ag.labelEl.style.display = "none";
        return;
      }
      ag.labelEl.style.display = "inline-flex";
      ag.labelEl.style.left = `${px}px`;
      ag.labelEl.style.top = `${py}px`;
    });
  }

  function renderCanvas2D(nowSec) {
    const w = canvas2d.width;
    const h = canvas2d.height;
    const isFull = document.body.classList.contains("pasture-fullscreen");
    const horizon = isFull ? h * 0.28 : h * 0.14;
    const grassBottom = isFull ? h * 0.92 : h * 0.42;

    const sky = ctx2d.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#7dd3fc");
    sky.addColorStop(1, "#e0f2fe");
    ctx2d.fillStyle = sky;
    ctx2d.fillRect(0, 0, w, horizon);

    const grass = ctx2d.createLinearGradient(0, horizon, 0, h);
    grass.addColorStop(0, "#4ade80");
    grass.addColorStop(1, "#16a34a");
    ctx2d.fillStyle = grass;
    ctx2d.fillRect(0, horizon, w, h - horizon);

    const sorted = [...agents].sort((a, b) => a.z - b.z);
    sorted.forEach((ag) => {
      const normX = (ag.x + 12) / 24;
      const normZ = (ag.z + 12) / 24;
      const sx = w * (0.12 + normX * 0.76);
      const sy = horizon + (grassBottom - horizon) * (0.18 + normZ * 0.76);
      const depthScale = 0.65 + normZ * 0.6;
      const s = depthScale * (ag.animal.status === "Buzağı" ? 0.62 : 1.0);
      const pal = breedColors(ag.animal.breed);

      ctx2d.fillStyle = "rgba(0,0,0,0.18)";
      ctx2d.beginPath();
      ctx2d.ellipse(sx, sy + 18 * s, 26 * s, 8 * s, 0, 0, Math.PI * 2);
      ctx2d.fill();

      const dir = ag.vx >= 0 ? 1 : -1;
      ctx2d.fillStyle = pal.hexBase;
      ctx2d.beginPath();
      ctx2d.roundRect(sx - 22 * s, sy - 10 * s, 44 * s, 22 * s, 8 * s);
      ctx2d.fill();
      ctx2d.fillStyle = pal.hexPatch;
      ctx2d.beginPath();
      ctx2d.arc(sx - 6 * s, sy - 2 * s, 7 * s, 0, Math.PI * 2);
      ctx2d.fill();

      const headBob = ag.isGrazing ? 7 * s : Math.sin(nowSec * 3) * 1.5;
      ctx2d.fillStyle = pal.hexBase;
      ctx2d.beginPath();
      ctx2d.roundRect(sx + dir * 18 * s - 8 * s, sy - 16 * s + headBob, 16 * s, 15 * s, 5 * s);
      ctx2d.fill();

      if (ag.labelEl) {
        ag.labelEl.style.display = "inline-flex";
        ag.labelEl.style.left = `${sx}px`;
        ag.labelEl.style.top = `${sy - 26 * s}px`;
      }
      ag._screenPos = { x: sx, y: sy, r: 28 * s };
    });
  }

  function startLoop() {
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      updateSimulation(dt, (now - clockStart) / 1000);
      animId = requestAnimationFrame(tick);
    };
    animId = requestAnimationFrame(tick);
  }

  function bindInteractions() {
    if (!containerEl) return;
    const getPoint = (e) => (e.touches && e.touches[0] ? e.touches[0] : e);

    containerEl.addEventListener("pointerdown", (e) => {
      isDragging = true;
      movedDist = 0;
      const pt = getPoint(e);
      dragStartX = pt.clientX;
      dragStartY = pt.clientY;
    });

    window.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      const pt = getPoint(e);
      const dx = pt.clientX - dragStartX;
      const dy = pt.clientY - dragStartY;
      movedDist += Math.abs(dx) + Math.abs(dy);
      targetCamAngle -= dx * 0.006;
      dragStartX = pt.clientX;
      dragStartY = pt.clientY;
    });

    window.addEventListener("pointerup", (e) => {
      if (!isDragging) return;
      isDragging = false;
      if (movedDist < 10 && e.target.closest("#pastureBgLayer")) {
        pickAnimalAt(e.clientX, e.clientY);
      }
    });
  }

  function pickAnimalAt(clientX, clientY) {
    if (!containerEl) return;
    const rect = containerEl.getBoundingClientRect();

    if (mode === "three" && raycaster && camera) {
      const mouse = new window.THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const meshes = [];
      agents.forEach((ag) => ag.mesh && meshes.push(ag.mesh.root));
      const hits = raycaster.intersectObjects(meshes, true);
      if (hits.length > 0) {
        const id = hits[0].object.userData.animalId;
        const found = agents.find((ag) => ag.animal.id === id);
        if (found) handleAgentClick(found, clientX, clientY);
      }
    } else if (mode === "canvas2d") {
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      for (let i = agents.length - 1; i >= 0; i--) {
        const sp = agents[i]._screenPos;
        if (sp && Math.hypot(x - sp.x, y - sp.y) <= sp.r) {
          handleAgentClick(agents[i], clientX, clientY);
          return;
        }
      }
    }
  }

  return {
    init,
    setAnimals,
    pickAnimalAt,
    startGame,
    stopGame,
    dropHay,
    refillWater,
    getGameState: () => ({ ...game }),
  };
})();
