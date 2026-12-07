/**
 * Hayvan Kimliğine Göre Deterministik SVG Avatar Üreteci
 * Küpe numarası, ırk (Holstein, Simental, Montofon, Jersey, Melez),
 * cinsiyet, statü (Buzağı/Besi/Sağmal) ve karne puanına göre benzersiz
 * çevrimdışı vektörel avatar üretir.
 */
const AnimalAvatar = (() => {
  function hashTag(str) {
    let h = 2166136261;
    const s = String(str || "TR");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function breedPalette(breed) {
    const b = (breed || "").toLowerCase();
    if (b.includes("holstein")) {
      return { base: "#ffffff", patch: "#1f2937", earInner: "#fda4af", muzzle: "#fecdd3", muzzleSpot: "#be123c" };
    }
    if (b.includes("simental")) {
      return { base: "#fffbeb", patch: "#b45309", earInner: "#fed7aa", muzzle: "#fed7aa", muzzleSpot: "#9a3412" };
    }
    if (b.includes("montofon")) {
      return { base: "#8b7867", patch: "#6b5b4d", earInner: "#e7d8c9", muzzle: "#efe5dc", muzzleSpot: "#4a3b31" };
    }
    if (b.includes("jersey")) {
      return { base: "#d4a373", patch: "#7f5539", earInner: "#f3d5b5", muzzle: "#f3d5b5", muzzleSpot: "#3d2616" };
    }
    return { base: "#f5f5f4", patch: "#78350f", earInner: "#fecaca", muzzle: "#fed7aa", muzzleSpot: "#7c2d12" };
  }

  function bgTint(scoreStatus) {
    if (scoreStatus === "Kırmızı") return "#fee2e2";
    if (scoreStatus === "Sarı") return "#fef9c3";
    return "#dcfce7";
  }

  function toSvg(animal) {
    const tag = String(animal?.ear_tag || "0000");
    const last4 = tag.replace(/[^A-Za-z0-9]/g, "").slice(-4) || "0000";
    const h = hashTag(tag);
    const pal = breedPalette(animal?.breed);
    const bg = bgTint(animal?.score_status);
    const isCalf = animal?.status === "Buzağı";
    const isMale = animal?.gender === "Erkek" || animal?.status === "Besi";

    // Küpe hash'inden benzersiz alın/yanak leke varyasyonları
    const patchVariant = h % 4;
    const spotX = 36 + ((h >> 3) % 24);
    const spotY = 30 + ((h >> 6) % 16);
    const spotR = 11 + ((h >> 9) % 8);
    const spot2X = 68 + ((h >> 12) % 22);
    const spot2Y = 34 + ((h >> 15) % 18);
    const spot2R = 10 + ((h >> 18) % 9);

    let coatPatches = "";
    if (patchVariant === 0) {
      coatPatches = `<circle cx="${spotX}" cy="${spotY}" r="${spotR}" fill="${pal.patch}" opacity="0.92"/>
                     <ellipse cx="${spot2X}" cy="${spot2Y}" rx="${spot2R}" ry="${spot2R - 2}" fill="${pal.patch}" opacity="0.9"/>`;
    } else if (patchVariant === 1) {
      coatPatches = `<path d="M24 32 Q46 22 54 44 Q42 60 24 54 Z" fill="${pal.patch}" opacity="0.92"/>
                     <circle cx="${spot2X}" cy="${spot2Y + 8}" r="${spot2R - 1}" fill="${pal.patch}" opacity="0.88"/>`;
    } else if (patchVariant === 2) {
      coatPatches = `<path d="M104 32 Q80 24 72 46 Q84 62 104 54 Z" fill="${pal.patch}" opacity="0.92"/>
                     <circle cx="${spotX + 4}" cy="${spotY + 12}" r="${spotR - 2}" fill="${pal.patch}" opacity="0.88"/>`;
    } else {
      coatPatches = `<ellipse cx="64" cy="30" rx="18" ry="11" fill="${pal.patch}" opacity="0.9"/>
                     <circle cx="${spotX}" cy="${spotY + 16}" r="8" fill="${pal.patch}" opacity="0.85"/>`;
    }

    // Boynuzlar (buzağıda yok, erkekte kısa kalın, dişide zarif)
    let horns = "";
    if (!isCalf) {
      horns = isMale
        ? `<path d="M36 30 Q26 16 34 12 Q40 16 44 26 Z" fill="#fef3c7" stroke="#b45309" stroke-width="1.8"/>
           <path d="M92 30 Q102 16 94 12 Q88 16 84 26 Z" fill="#fef3c7" stroke="#b45309" stroke-width="1.8"/>`
        : `<path d="M38 28 Q26 16 24 10 Q32 14 44 24 Z" fill="#fef3c7" stroke="#92400e" stroke-width="1.5"/>
           <path d="M90 28 Q102 16 104 10 Q96 14 84 24 Z" fill="#fef3c7" stroke="#92400e" stroke-width="1.5"/>`;
    }

    const headRx = isCalf ? 30 : isMale ? 34 : 31;
    const headRy = isCalf ? 29 : 34;
    const headCy = isCalf ? 64 : 60;
    const eyeR = isCalf ? 4.8 : 4.2;

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
      <defs>
        <clipPath id="headClip_${h}">
          <ellipse cx="64" cy="${headCy}" rx="${headRx}" ry="${headRy}"/>
        </clipPath>
      </defs>
      <rect width="128" height="128" rx="20" fill="${bg}"/>
      <!-- Kulaklar -->
      <ellipse cx="26" cy="${headCy - 12}" rx="15" ry="9" transform="rotate(-18 26 ${headCy - 12})" fill="${pal.patch}" stroke="#374151" stroke-width="1.5"/>
      <ellipse cx="26" cy="${headCy - 11}" rx="9" ry="5" transform="rotate(-18 26 ${headCy - 11})" fill="${pal.earInner}"/>
      <ellipse cx="102" cy="${headCy - 12}" rx="15" ry="9" transform="rotate(18 102 ${headCy - 12})" fill="${pal.patch}" stroke="#374151" stroke-width="1.5"/>
      <ellipse cx="102" cy="${headCy - 11}" rx="9" ry="5" transform="rotate(18 102 ${headCy - 11})" fill="${pal.earInner}"/>
      ${horns}
      <!-- Baş Silueti & Leke Deseni -->
      <ellipse cx="64" cy="${headCy}" rx="${headRx}" ry="${headRy}" fill="${pal.base}" stroke="#374151" stroke-width="2"/>
      <g clip-path="url(#headClip_${h})">${coatPatches}</g>
      <ellipse cx="64" cy="${headCy}" rx="${headRx}" ry="${headRy}" fill="none" stroke="#374151" stroke-width="2"/>
      <!-- Gözler -->
      <circle cx="50" cy="${headCy - 4}" r="${eyeR}" fill="#111827"/>
      <circle cx="48.8" cy="${headCy - 5.4}" r="1.4" fill="#ffffff"/>
      <circle cx="78" cy="${headCy - 4}" r="${eyeR}" fill="#111827"/>
      <circle cx="76.8" cy="${headCy - 5.4}" r="1.4" fill="#ffffff"/>
      <!-- Burun / Ağız -->
      <ellipse cx="64" cy="${headCy + 19}" rx="${isCalf ? 18 : 21}" ry="${isCalf ? 11 : 13}" fill="${pal.muzzle}" stroke="#9a3412" stroke-width="1.4"/>
      <circle cx="56" cy="${headCy + 17}" r="2.7" fill="${pal.muzzleSpot}"/>
      <circle cx="72" cy="${headCy + 17}" r="2.7" fill="${pal.muzzleSpot}"/>
      <path d="M58 ${headCy + 24} Q64 ${headCy + 28} 70 ${headCy + 24}" fill="none" stroke="${pal.muzzleSpot}" stroke-width="1.6" stroke-linecap="round"/>
      <!-- Sarı Kulak Küpesi (Son 4 Hane) -->
      <rect x="10" y="${headCy - 4}" width="26" height="15" rx="3.5" fill="#facc15" stroke="#854d0e" stroke-width="1.4"/>
      <text x="23" y="${headCy + 6.5}" text-anchor="middle" font-family="monospace, sans-serif" font-size="8.2" font-weight="800" fill="#111827">${last4}</text>
    </svg>`;
  }

  function toDataUri(animal) {
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSvg(animal));
  }

  return { toSvg, toDataUri };
})();
