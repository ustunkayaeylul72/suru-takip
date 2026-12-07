/**
 * Kamera ile QR kod okuma (BarcodeDetector API + manuel küpe/QR fallback).
 */
const QRScanner = (() => {
  let stream = null;
  let rafId = null;
  let scanning = false;

  async function start(videoEl, statusEl, onDetected) {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      statusEl.textContent =
        "Bu tarayıcıda canlı kamera erişimi yok; aşağıdaki alana küpe veya QR kodu yazabilirsiniz.";
      return;
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      videoEl.srcObject = stream;
      await videoEl.play();
      scanning = true;

      if ("BarcodeDetector" in window) {
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        statusEl.textContent = "Kamerayı hayvan kartındaki QR koda tutun...";
        const scanLoop = async () => {
          if (!scanning) return;
          try {
            const barcodes = await detector.detect(videoEl);
            if (barcodes && barcodes.length > 0) {
              const raw = barcodes[0].rawValue;
              stop();
              onDetected(raw);
              return;
            }
          } catch (_) {
            // Kare okuma hatasını yoksay ve devam et
          }
          rafId = requestAnimationFrame(scanLoop);
        };
        rafId = requestAnimationFrame(scanLoop);
      } else {
        statusEl.textContent =
          "Kamera açık (tarayıcı yerleşik QR okuyucu desteklemiyor). Küpe no veya QR kodunu aşağıdan aratabilirsiniz.";
      }
    } catch (err) {
      statusEl.textContent =
        "Kamera izni alınamadı. Küpe numarasının son 4 hanesini girerek hayvanı açabilirsiniz.";
    }
  }

  function stop() {
    scanning = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  return { start, stop };
})();
