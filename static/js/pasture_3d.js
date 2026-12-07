/**
 * Canlı 3D Sürü Çayırı (Three.js 3D + Çevrimdışı 2.5D Canvas Yedek Motoru)
 * - Kayıtlı hayvanları ırk, cinsiyet, yaş ve küpe numarasına göre 3D modellerle
 *   çimenlik bir çayırda gezdirir.
 * - Buzağılar (yavrular), kayıtlı annelerinin yanında yürür.
 * - Hayvanların üzerine veya etiketine tıklandığında kimlik/sağlık bilgileri açılır.
 */
const Pasture3D = (() => {
  let containerEl = null;
  let labelsEl = null;
  let onSelectCb = null;
  let animalsData = [];
  let agents = [];
  let animId = null;
  let mode = null; // "three" | "canvas2d"

  // Three.js nesneleri
  let scene, camera, renderer, raycaster;
  let camAngle = 0.25;
  let camPitch = 0.38;
  let camDist = 23;
  let targetCamAngle = 0.25;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let movedDist = 0;
  let clockStart = performance.now();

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

  function init(container, labelsContainer, onSelectAnimal) {
    containerEl = container;
    labelsEl = labelsContainer;
    onSelectCb = onSelectAnimal;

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
    startLoop();
  }

  // =========================================================================
  // THREE.JS 3D ÇAYIR SAHNESİ
  // =========================================================================
  function initThreeScene() {
    const T = window.THREE;
    scene = new T.Scene();
    scene.background = new T.Color(0xbbe7fe);
    scene.fog = new T.Fog(0xcff0ff, 26, 68);

    const w = containerEl.clientWidth || window.innerWidth;
    const h = containerEl.clientHeight || window.innerHeight;
    camera = new T.PerspectiveCamera(45, w / h, 0.1, 120);

    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    containerEl.innerHTML = "";
    containerEl.appendChild(renderer.domElement);

    raycaster = new T.Raycaster();

    // Güneş & Ortam Işıkları
    const hemi = new T.HemisphereLight(0xf0f9ff, 0x2e7d32, 0.78);
    scene.add(hemi);

    const sun = new T.DirectionalLight(0xfffbeb, 0.95);
    sun.position.set(18, 28, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 70;
    const d = 22;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    // Zemin: Geniş Yeşil Çayır
    const groundGeo = new T.CircleGeometry(48, 48);
    const groundMat = new T.MeshLambertMaterial({ color: 0x4ade80 });
    const ground = new T.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // Koyu/açık çimen yamaları ve çiçekler
    const patchColors = [0x22c55e, 0x86efac, 0x16a34a];
    for (let i = 0; i < 42; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const rad = 2 + ((i * 7.3) % 20);
      const pGeo = new T.CircleGeometry(1.1 + (i % 3) * 0.7, 12);
      const pMat = new T.MeshLambertMaterial({ color: patchColors[i % patchColors.length] });
      const p = new T.Mesh(pGeo, pMat);
      p.rotation.x = -Math.PI / 2;
      p.position.set(Math.cos(ang) * rad, 0.015 + (i % 3) * 0.002, Math.sin(ang) * rad);
      p.receiveShadow = true;
      scene.add(p);
    }

    // Çayır Çitleri (Ahşap direk + yatay çıtalar)
    const fenceMat = new T.MeshLambertMaterial({ color: 0x92400e });
    const fenceRadius = 16.5;
    const fenceCount = 24;
    for (let i = 0; i < fenceCount; i++) {
      const a1 = (i / fenceCount) * Math.PI * 2;
      const a2 = ((i + 1) / fenceCount) * Math.PI * 2;
      const x1 = Math.cos(a1) * fenceRadius;
      const z1 = Math.sin(a1) * fenceRadius;
      const x2 = Math.cos(a2) * fenceRadius;
      const z2 = Math.sin(a2) * fenceRadius;

      const post = new T.Mesh(new T.BoxGeometry(0.18, 1.05, 0.18), fenceMat);
      post.position.set(x1, 0.52, z1);
      post.castShadow = true;
      scene.add(post);

      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      const rotY = Math.atan2(dx, dz);
      [0.42, 0.8].forEach((ry) => {
        const rail = new T.Mesh(new T.BoxGeometry(0.08, 0.09, segLen), fenceMat);
        rail.position.set((x1 + x2) / 2, ry, (z1 + z2) / 2);
        rail.rotation.y = rotY;
        rail.castShadow = true;
        scene.add(rail);
      });
    }

    // Arka Planda Ahır Silueti + Ağaçlar
    buildBarnAndTrees(T);

    // Bulutlar
    const cloudMat = new T.MeshLambertMaterial({ color: 0xffffff });
    for (let i = 0; i < 6; i++) {
      const cg = new T.Group();
      for (let j = 0; j < 3; j++) {
        const puff = new T.Mesh(new T.SphereGeometry(1.4 - j * 0.25, 10, 8), cloudMat);
        puff.position.set((j - 1) * 1.3, j === 1 ? 0.4 : 0, 0);
        cg.add(puff);
      }
      cg.position.set(-22 + i * 9, 13 + (i % 2) * 2, -26 - (i % 3) * 4);
      scene.add(cg);
    }

    window.addEventListener("resize", handleResize);
  }

  function buildBarnAndTrees(T) {
    const barn = new T.Group();
    const wall = new T.Mesh(
      new T.BoxGeometry(6.5, 3.2, 4.8),
      new T.MeshLambertMaterial({ color: 0xdc2626 })
    );
    wall.position.y = 1.6;
    wall.castShadow = true;
    wall.receiveShadow = true;
    barn.add(wall);

    const roof = new T.Mesh(
      new T.ConeGeometry(4.9, 2.2, 4),
      new T.MeshLambertMaterial({ color: 0x78350f })
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 4.25;
    roof.castShadow = true;
    barn.add(roof);

    const door = new T.Mesh(
      new T.BoxGeometry(1.8, 2.0, 0.15),
      new T.MeshLambertMaterial({ color: 0xfef3c7 })
    );
    door.position.set(0, 1.0, 2.42);
    barn.add(door);

    barn.position.set(-13, 0, -21);
    barn.rotation.y = 0.45;
    scene.add(barn);

    // Ağaçlar
    const trunkMat = new T.MeshLambertMaterial({ color: 0x78350f });
    const leafMat = new T.MeshLambertMaterial({ color: 0x15803d });
    const treeCoords = [
      [14, -20],
      [19, -14],
      [-20, -12],
      [-19, 12],
      [18, 13],
      [4, -23],
    ];
    treeCoords.forEach(([tx, tz], idx) => {
      const tg = new T.Group();
      const trunk = new T.Mesh(new T.CylinderGeometry(0.28, 0.38, 2.1, 7), trunkMat);
      trunk.position.y = 1.05;
      trunk.castShadow = true;
      tg.add(trunk);
      const crown = new T.Mesh(new T.DodecahedronGeometry(1.6 + (idx % 2) * 0.35, 1), leafMat);
      crown.position.y = 3.0;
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
    const scale = isCalf ? 0.58 : isMale ? 1.08 : 0.96;

    const root = new T.Group();
    root.scale.set(scale, scale, scale);

    const bodyMat = new T.MeshLambertMaterial({ color: pal.base });
    const patchMat = new T.MeshLambertMaterial({ color: pal.patch });
    const hoofMat = new T.MeshLambertMaterial({ color: 0x1f2937 });
    const hornMat = new T.MeshLambertMaterial({ color: 0xfef3c7 });
    const earTagMat = new T.MeshLambertMaterial({ color: 0xfacc15 });
    const muzzleMat = new T.MeshLambertMaterial({ color: pal.muzzle });

    // Durum / Arınma Halkası (hayvanın altındaki çimende)
    const ringGeo = new T.RingGeometry(0.75, 0.95, 24);
    const ringMat = new T.MeshBasicMaterial({
      color: scoreRingColor(animal),
      side: T.DoubleSide,
      transparent: true,
      opacity: animal.active_withdrawal ? 0.92 : 0.55,
    });
    const ring = new T.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    root.add(ring);

    // Gövde
    const body = new T.Mesh(new T.BoxGeometry(0.95, 0.88, 1.65), bodyMat);
    body.position.set(0, 1.02, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    // Irka & Küpe hash'ine göre benek yamaları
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

    // Sağmal inek memesi
    if (animal.status === "Sağmal") {
      const udder = new T.Mesh(new T.SphereGeometry(0.24, 10, 8), muzzleMat);
      udder.position.set(0, 0.56, -0.42);
      root.add(udder);
    }

    // Baş grubu (otlama animasyonu için ayrı pivot)
    const headGroup = new T.Group();
    headGroup.position.set(0, 1.24, 0.92);

    const head = new T.Mesh(new T.BoxGeometry(0.62, 0.58, 0.66), bodyMat);
    head.position.set(0, 0, 0.12);
    head.castShadow = true;
    headGroup.add(head);

    const muzzle = new T.Mesh(new T.BoxGeometry(0.5, 0.28, 0.24), muzzleMat);
    muzzle.position.set(0, -0.14, 0.48);
    headGroup.add(muzzle);

    // Gözler
    const eyeMat = new T.MeshBasicMaterial({ color: 0x111827 });
    [-0.22, 0.22].forEach((ex) => {
      const eye = new T.Mesh(new T.BoxGeometry(0.08, 0.09, 0.08), eyeMat);
      eye.position.set(ex, 0.1, 0.43);
      headGroup.add(eye);
    });

    // Kulaklar + Sarı Küpe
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

    // Boynuzlar (buzağı hariç)
    if (!isCalf) {
      [-0.22, 0.22].forEach((hx, idx) => {
        const horn = new T.Mesh(new T.ConeGeometry(0.06, isMale ? 0.34 : 0.26, 6), hornMat);
        horn.position.set(hx, 0.36, 0.05);
        horn.rotation.z = idx === 0 ? 0.45 : -0.45;
        headGroup.add(horn);
      });
    }

    root.add(headGroup);

    // 4 Bacak (yürüyüş animasyonu için pivot)
    const legs = [];
    const legOffsets = [
      [-0.28, 0.56],
      [0.28, 0.56],
      [-0.28, -0.56],
      [0.28, -0.56],
    ];
    legOffsets.forEach(([lx, lz]) => {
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

    // Kuyruk
    const tailPivot = new T.Group();
    tailPivot.position.set(0, 1.25, -0.84);
    const tailMesh = new T.Mesh(new T.BoxGeometry(0.09, 0.65, 0.09), patchMat);
    tailMesh.position.y = -0.32;
    tailPivot.add(tailMesh);
    root.add(tailPivot);

    // Tıklanabilir mesh referanslarına hayvan ID'sini yaz
    root.traverse((obj) => {
      if (obj.isMesh) obj.userData.animalId = animal.id;
    });

    return { root, headGroup, legs, tailPivot, ring };
  }

  // =========================================================================
  // ÇEVRİMDIŞI 2.5D PERSPEKTİF CANVAS YEDEK SAHNESİ
  // =========================================================================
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
        // Ana ekranda çayır penceresi üstte olduğu için sürüyü üst görünür alana hizala
        camera.setViewOffset(w, h, 0, Math.round(h * 0.24), w, h);
      }
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    } else if (canvas2d) {
      canvas2d.width = w;
      canvas2d.height = h;
    }
  }

  // =========================================================================
  // SÜRÜ AJANLARI & ANNE-BUZAĞI EŞLEŞTİRME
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

    // Anne küpe haritası (buzağıların annelerini takip etmesi için)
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
      const ang = ((idx + 1) * 2.1) % (Math.PI * 2);
      const rad = 2.5 + ((h % 100) / 100) * 9.5;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;

      const ag = {
        animal,
        motherId,
        x,
        z,
        vx: 0,
        vz: 0,
        rotY: ang,
        targetX: x + (Math.random() - 0.5) * 6,
        targetZ: z + (Math.random() - 0.5) * 6,
        grazeTimer: Math.random() * 4,
        isGrazing: false,
        walkPhase: Math.random() * Math.PI * 2,
        calfOffsetAngle: (idx % 2 === 0 ? 1 : -1) * 1.15,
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
      btn.className = "pasture-label" + (a.active_withdrawal ? " is-locked" : "");
      const last4 = (a.ear_tag || "").slice(-4);
      const icon = ag.motherId ? "&#128046;" : a.status === "Buzağı" ? "&#128046;" : "";
      btn.innerHTML = `${icon ? icon + " " : ""}<strong>${escapeLbl(last4)}</strong>${a.name ? " " + escapeLbl(a.name) : ""}`;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (onSelectCb) onSelectCb(ag.animal);
      });
      labelsEl.appendChild(btn);
      ag.labelEl = btn;
    });
  }

  function escapeLbl(s) {
    return String(s || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  // =========================================================================
  // HAREKET VE ANİMASYON DÖNGÜSÜ
  // =========================================================================
  function updateSimulation(dt, nowSec) {
    const byId = new Map(agents.map((ag) => [ag.animal.id, ag]));
    const fenceLimit = 13.5;

    // 1. Önce yetişkin / bağımsız hayvanları güncelle
    agents.forEach((ag) => {
      if (ag.motherId && byId.has(ag.motherId)) return;

      ag.grazeTimer -= dt;
      if (ag.grazeTimer <= 0) {
        ag.isGrazing = !ag.isGrazing;
        ag.grazeTimer = ag.isGrazing ? 2.5 + Math.random() * 3.5 : 3.5 + Math.random() * 5.0;
        if (!ag.isGrazing) {
          const ang = Math.random() * Math.PI * 2;
          const rad = 1.5 + Math.random() * 11.0;
          ag.targetX = Math.cos(ang) * rad;
          ag.targetZ = Math.sin(ang) * rad;
        }
      }

      const dx = ag.targetX - ag.x;
      const dz = ag.targetZ - ag.z;
      const dist = Math.hypot(dx, dz);

      if (!ag.isGrazing && dist > 0.35) {
        const speed = ag.animal.status === "Buzağı" ? 1.55 : 1.15;
        ag.vx = (dx / dist) * speed;
        ag.vz = (dz / dist) * speed;
        ag.x += ag.vx * dt;
        ag.z += ag.vz * dt;
        ag.rotY = Math.atan2(ag.vx, ag.vz);
        ag.walkPhase += dt * speed * 5.5;
      } else {
        ag.vx = 0;
        ag.vz = 0;
      }

      // Çit sınırında tut
      const r = Math.hypot(ag.x, ag.z);
      if (r > fenceLimit) {
        ag.x = (ag.x / r) * fenceLimit;
        ag.z = (ag.z / r) * fenceLimit;
      }
    });

    // 2. Yavrular (Buzağılar) annelerinin yanında/arkasında yürür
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
        const speed = Math.min(2.3, 0.9 + dist * 0.9);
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

    // 3. 3D Mesh pozisyon ve eklem animasyonları
    if (mode === "three") {
      agents.forEach((ag) => {
        if (!ag.mesh) return;
        const { root, headGroup, legs, tailPivot, ring } = ag.mesh;
        root.position.set(ag.x, 0, ag.z);
        root.rotation.y = ag.rotY;

        const moving = Math.hypot(ag.vx, ag.vz) > 0.08;
        const swing = moving ? Math.sin(ag.walkPhase) * 0.42 : 0;
        legs[0].rotation.x = swing;
        legs[3].rotation.x = swing;
        legs[1].rotation.x = -swing;
        legs[2].rotation.x = -swing;

        // Otlama baş eğimi veya yürürken hafif sallanma
        const targetPitch = ag.isGrazing ? 0.62 + Math.sin(nowSec * 3.5) * 0.08 : Math.sin(ag.walkPhase * 0.5) * 0.05;
        headGroup.rotation.x += (targetPitch - headGroup.rotation.x) * Math.min(1, dt * 6);
        tailPivot.rotation.z = Math.sin(nowSec * 3.2 + ag.animal.id) * 0.25;

        if (ag.animal.active_withdrawal) {
          ring.material.opacity = 0.55 + Math.abs(Math.sin(nowSec * 4)) * 0.45;
        }
      });

      // Kamera yumuşak dönüşü
      if (!isDragging) {
        targetCamAngle += dt * 0.035;
      }
      camAngle += (targetCamAngle - camAngle) * Math.min(1, dt * 5);
      camera.position.set(
        Math.sin(camAngle) * camDist,
        camDist * camPitch,
        Math.cos(camAngle) * camDist
      );
      camera.lookAt(0, 1.0, 0);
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
      ag.labelEl.style.display = "inline-flex";
      ag.labelEl.style.left = `${px}px`;
      ag.labelEl.style.top = `${py}px`;
    });
  }

  function renderCanvas2D(nowSec) {
    const w = canvas2d.width;
    const h = canvas2d.height;
    const isFull = document.body.classList.contains("pasture-fullscreen");
    const horizon = isFull ? h * 0.3 : h * 0.14;
    const grassBottom = isFull ? h * 0.92 : h * 0.42;

    // Gökyüzü
    const sky = ctx2d.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#7dd3fc");
    sky.addColorStop(1, "#e0f2fe");
    ctx2d.fillStyle = sky;
    ctx2d.fillRect(0, 0, w, horizon);

    // Çayır zemini
    const grass = ctx2d.createLinearGradient(0, horizon, 0, h);
    grass.addColorStop(0, "#4ade80");
    grass.addColorStop(1, "#16a34a");
    ctx2d.fillStyle = grass;
    ctx2d.fillRect(0, horizon, w, h - horizon);

    // Derinliğe göre sırala ve çiz
    const sorted = [...agents].sort((a, b) => a.z - b.z);
    sorted.forEach((ag) => {
      const normX = (ag.x + 15) / 30;
      const normZ = (ag.z + 15) / 30;
      const sx = w * (0.12 + normX * 0.76);
      const sy = horizon + (grassBottom - horizon) * (0.18 + normZ * 0.76);
      const depthScale = 0.65 + normZ * 0.65;
      const isCalf = ag.animal.status === "Buzağı";
      const s = depthScale * (isCalf ? 0.62 : 1.0);
      const pal = breedColors(ag.animal.breed);

      // Gölge & Durum halkası
      ctx2d.fillStyle = "rgba(0,0,0,0.18)";
      ctx2d.beginPath();
      ctx2d.ellipse(sx, sy + 18 * s, 26 * s, 8 * s, 0, 0, Math.PI * 2);
      ctx2d.fill();

      // Gövde
      const dir = ag.vx >= 0 ? 1 : -1;
      ctx2d.fillStyle = pal.hexBase;
      ctx2d.beginPath();
      ctx2d.roundRect(sx - 22 * s, sy - 10 * s, 44 * s, 22 * s, 8 * s);
      ctx2d.fill();
      ctx2d.fillStyle = pal.hexPatch;
      ctx2d.beginPath();
      ctx2d.arc(sx - 6 * s, sy - 2 * s, 7 * s, 0, Math.PI * 2);
      ctx2d.fill();

      // Baş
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

  // =========================================================================
  // DOKUNMA / TIKLAMA & KAMERA KONTROLÜ
  // =========================================================================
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
        if (found && onSelectCb) onSelectCb(found.animal);
      }
    } else if (mode === "canvas2d") {
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      for (let i = agents.length - 1; i >= 0; i--) {
        const sp = agents[i]._screenPos;
        if (sp && Math.hypot(x - sp.x, y - sp.y) <= sp.r) {
          if (onSelectCb) onSelectCb(agents[i].animal);
          return;
        }
      }
    }
  }

  return { init, setAnimals, pickAnimalAt };
})();
