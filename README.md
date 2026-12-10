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

---

## Gerçek WhatsApp Hesabınızı Bağlama (Ücretsiz Meta Cloud API + Render)

Uygulamadaki **💬 WhatsApp** sekmesi yerel/GitHub Pages üzerinde mesaj ayrıştırmayı test etmenizi sağlar. Telefonunuzdaki **gerçek WhatsApp** hesabınızdan yazdığınız mesajların sunucuya gelmesi ve haftalık/aylık raporların telefonunuza otomatik düşmesi için:

### Adım 1: Python Sunucusunu Ücretsiz Yayına Alın (Render.com)
1. [render.com](https://render.com) üzerinde GitHub hesabınızla oturum açın.
2. **New → Blueprint** (veya **Web Service**) seçip `ustunkayaeylul72/suru-takip` deposunu bağlayın (`render.yaml` ve `Procfile` otomatik algılanır).
3. Verilerin sunucu yeniden başladığında silinmemesi için ücretsiz bir PostgreSQL (`Neon.tech` veya `Render Postgres`) bağlantı adresini `DATABASE_URL` ortam değişkenine ekleyin.
4. Deploy tamamlandığında adresiniz şu şekilde olur: `https://<uygulama-adiniz>.onrender.com`

### Adım 2: Meta Developer Panelinden Ücretsiz WhatsApp Cloud API Alın
1. [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App → Business → WhatsApp** ürününü ekleyin.
2. **WhatsApp → API Setup** ekranından şu iki bilgiyi kopyalayın:
   - `Temporary / Permanent Access Token` → Render'da **`WA_ACCESS_TOKEN`** değişkenine yapıştırın.
   - `Phone Number ID` → Render'da **`WA_PHONE_NUMBER_ID`** değişkenine yapıştırın.
   - Kendi numaranızı `To` listesine ekleyin (`WA_DEFAULT_PHONE` olarak `905xxxxxxxxx` girin).
3. **WhatsApp → Configuration → Webhook → Edit** bölümüne girin:
   - **Callback URL:** `https://<uygulama-adiniz>.onrender.com/api/whatsapp/webhook`
   - **Verify Token:** `suru-takip-wp-token` (veya Render'daki `WA_VERIFY_TOKEN` değeriniz)
   - Doğrulama sonrası **Webhook Fields → `messages`** kutucuğunu **Subscribe** edin.

### Maliyet Notu
- **Gelen mesajlar:** Her zaman **ücretsiz**.
- **24 saat yanıt penceresi içi (Servis mesajları):** Aylık **ilk 1.000 mesaj ücretsiz** (tek bir çiftlik için ücretsiz sınırın içinde kalır).
- **Test Numarası:** Kredi kartı eklemeden 5 kayıtlı numaraya kadar ücretsiz kullanılabilir. *(Meta resmi API'si normal çok kişili WhatsApp gruplarını desteklemez; telefonunuzdan bota birebir yazarak kullanılır.)*
