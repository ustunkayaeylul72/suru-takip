# Akıllı Sürü Takip ve Karar Destek Sistemi (MVP)

Küçük ve orta ölçekli büyükbaş hayvancılık işletmeleri için, minimum veri girişiyle maksimum hata ve zarar önleme odaklı, donanım veya sensör bağımlılığı olmayan mobil uyumlu (PWA) **Akıllı Sürü Takip ve Karar Destek Web Uygulaması**.

## Öne Çıkan Özellikler

- **Akıllı Ana Ekran (5 Saniyelik Özet):** Toplam hayvan, aktif sağmal, gebe sayısı, günlük hayvan başı ortalama süt, kritik uyarılar bandı ve tek dokunuşla tamamlanabilen günlük görevler.
- **5 Aşamalı Otomatik Üreme Zinciri:** Tek tohumlama tarihinden (`T_0`) itibaren 21. gün kızgınlık kontrolü, 50. gün gebelik muayenesi, 223. gün kuruya çıkarma, 268. gün doğum bölmesi hazırlığı ve 283. gün tahmini doğum görevlerini otomatik üretir.
- **Doğum & Buzağı Zinciri:** Doğum kaydında anne otomatik `Sağmal` statüsüne geçer; tek tuşla buzağı kartı açılır ve 0. gün kolostrum, +15. gün boynuz köreltme, +65. gün sütten kesme, +435. gün ilk tohumlama hedefi görevleri oluşturulur.
- **Akrabalı Yetiştirme Kalkanı:** Tohumlama öncesi seçilen boğa/tohum kodunu baba ve anne tarafından dede soy kütüğüyle karşılaştırıp risk varsa uyarı modalı gösterir.
- **Süt Tankı Arınma Süresi Kilidi:** Arınma süresi aktif olan hayvanları ana ekranda ve kart üstünde kırmızı uyarıyla işaretler.
- **Tank Sütü "Sessiz Kayıp" Anomalisi:** Günlük toplam/hayvan başı tank sütü son 7 günlük ortalamanın %8 veya daha fazla altına düştüğünde uyarı üretir.
- **Hızlı Karne Puanı (`Yeşil / Sarı / Kırmızı`):** Üreme başarısı, son 90 günlük tekrarlayan mastitis/ayak tedavileri ve sürü ortalamasına göre verimi otomatik puanlar.
- **Yem Stok & Kârlılık Takibi:** Kalan gün hesabı (`<= 5` gün sipariş uyarısı), günlük yem gideri / süt geliri ve brüt marj özeti.
- **Çevrimdışı PWA & Görsel Optimizasyonu:** Yüklenen tüm hayvan ve tarih damgalı lezyon fotoğrafları ön yüzde otomatik maksimum `800x800 px` WebP/JPEG boyutuna küçültülür; sık kullanılan kartlar ve küçük görseller `IndexedDB` / `localStorage` + Service Worker ile önbelleklenir.
- **Çevrimdışı QR Kod & Veteriner Raporu:** Her hayvana özel SVG QR kod üretimi, kamera/küpe son 4 hane arama ve yazdırılabilir / WhatsApp paylaşılabilir veteriner özet sayfası.

## Kurulum ve Çalıştırma

### 1. Gereksinimleri Yükleyin

```bash
pip install -r requirements.txt
```

### 2. Uygulamayı Başlatın

```bash
python app.py
```

Uygulama ilk açılışta `instance/suru_takibi.db` SQLite veritabanını otomatik oluşturur ve 10 örnek hayvan, aktif bir süt arınma kilidi, yaklaşan kuruya çıkarma/doğum bölmesi görevleri, 9 günlük tank sütü verisi ve yem stoklarıyla başlar.

Tarayıcıda açın: `http://127.0.0.1:5000`

### PostgreSQL ile Çalıştırma (Opsiyonel)

Ortam değişkeni tanımlayarak doğrudan PostgreSQL'e geçebilirsiniz:

```bash
set DATABASE_URL=postgresql://kullanici:sifre@localhost:5432/suru_takibi
python app.py
```

### 3. Otomatik Testleri Çalıştırın

```bash
python -m unittest discover -s tests -v
```
