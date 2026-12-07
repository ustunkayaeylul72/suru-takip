/**
 * Süt verimi grafikleri (Chart.js birincil + çevrimdışı Canvas yedek çizici).
 */
const MilkCharts = (() => {
  let tankChartInstance = null;
  let animalChartInstance = null;

  function drawFallbackBarChart(canvas, labels, values, lineValues, labelText) {
    const ctx = canvas.getContext("2d");
    const w = (canvas.width = canvas.parentElement?.clientWidth || 320);
    const h = (canvas.height = 220);
    ctx.clearRect(0, 0, w, h);

    if (!values.length) {
      ctx.fillStyle = "#6b7280";
      ctx.font = "14px sans-serif";
      ctx.fillText("Henüz grafik verisi yok.", 20, 40);
      return;
    }

    const pad = { top: 24, right: 16, bottom: 32, left: 38 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;
    const maxVal = Math.max(...values, ...(lineValues || [0]), 10) * 1.15;
    const barW = Math.max(8, cw / values.length - 6);

    ctx.strokeStyle = "#e5e7eb";
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, h - pad.bottom);
    ctx.lineTo(w - pad.right, h - pad.bottom);
    ctx.stroke();

    values.forEach((v, idx) => {
      const x = pad.left + idx * (cw / values.length) + 3;
      const bh = (v / maxVal) * ch;
      const y = h - pad.bottom - bh;
      ctx.fillStyle = "#0f766e";
      ctx.fillRect(x, y, barW, bh);

      if (idx % Math.ceil(values.length / 6) === 0 || idx === values.length - 1) {
        ctx.fillStyle = "#4b5563";
        ctx.font = "10px sans-serif";
        ctx.fillText(labels[idx] || "", x, h - 12);
      }
    });

    if (lineValues && lineValues.length === values.length) {
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 2;
      ctx.beginPath();
      lineValues.forEach((v, idx) => {
        const x = pad.left + idx * (cw / values.length) + barW / 2 + 3;
        const y = h - pad.bottom - (v / maxVal) * ch;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    ctx.fillStyle = "#111827";
    ctx.font = "bold 12px sans-serif";
    ctx.fillText(labelText, pad.left, 16);
  }

  function renderTank14DayChart(canvas, records) {
    const labels = records.map((r) => (r.record_date || "").slice(5));
    const avgValues = records.map((r) => r.avg_per_animal || 0);
    const totalValues = records.map((r) => r.total_liters || 0);

    if (typeof window.Chart === "undefined") {
      drawFallbackBarChart(
        canvas,
        labels,
        avgValues,
        null,
        "Hayvan Başı Ort. Süt (L/Gün)"
      );
      return;
    }

    if (tankChartInstance) tankChartInstance.destroy();
    tankChartInstance = new window.Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Hayvan Başı Ort. (L)",
            data: avgValues,
            borderColor: "#0f766e",
            backgroundColor: "rgba(15, 118, 110, 0.16)",
            borderWidth: 3,
            tension: 0.25,
            fill: true,
            yAxisID: "y",
          },
          {
            label: "Toplam Tank (L)",
            data: totalValues,
            borderColor: "#d97706",
            borderDash: [5, 4],
            borderWidth: 2,
            tension: 0.2,
            fill: false,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
        scales: {
          y: {
            beginAtZero: true,
            title: { display: true, text: "L / Hayvan" },
          },
          y1: {
            beginAtZero: true,
            position: "right",
            grid: { drawOnChartArea: false },
            title: { display: true, text: "Toplam L" },
          },
        },
      },
    });
  }

  function renderAnimalMilkComparisonChart(canvas, records, herdAvg) {
    const sorted = [...records].sort((a, b) =>
      (a.record_date || "").localeCompare(b.record_date || "")
    );
    const labels = sorted.map((r) => (r.record_date || "").slice(5));
    const values = sorted.map((r) => r.total_liters || 0);
    const herdLine = sorted.map(() => herdAvg || 0);

    if (typeof window.Chart === "undefined") {
      drawFallbackBarChart(
        canvas,
        labels,
        values,
        herdLine,
        "Bireysel Verim vs Sürü Ortalaması (L)"
      );
      return;
    }

    if (animalChartInstance) animalChartInstance.destroy();
    animalChartInstance = new window.Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Bireysel Süt (L)",
            data: values,
            backgroundColor: "#0f766e",
            borderRadius: 6,
          },
          {
            label: "Sürü Ortalaması (L)",
            data: herdLine,
            type: "line",
            borderColor: "#dc2626",
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
        scales: { y: { beginAtZero: true } },
      },
    });
  }

  return { renderTank14DayChart, renderAnimalMilkComparisonChart };
})();
