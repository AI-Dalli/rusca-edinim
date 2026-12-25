# Rusça Edinim · Aida (Seviye 1 · A0)

Doruk | Lingodots'un anlaşılabilir girdi (`comprehensible input`) ilkelerine göre hazırlanmış, **GitHub Pages + Firebase Auth & Cloud Firestore (Ücretsiz Spark Plan)** ile hem bilgisayarda hem telefonda çalışan kişisel Rusça edinim uygulaması.

## Mimari
- **Önyüz (Hosting):** Tamamen statik HTML/CSS/JS — GitHub Pages (`https://ai-dalli.github.io/rusca-edinim/`).
- **Veritabanı & Giriş:** Firebase Auth (E-posta/Şifre) + Cloud Firestore Standard (`eur3`, ücretsiz **Spark** planı — faturalandırma kapalı).
- **Güvenlik:** [firestore.rules](firestore.rules) ile tüm veriler yalnızca `/users/{uid}/...` altında tutulur ve sadece oturum açmış hesap sahibi okuyup yazabilir. Public repo içinde kişisel ilerleme verisi tutulmaz.
- **Sesler:** Bölüm sesleri (`./audio/ep001`–`ep003`) ve 259 kelimelik telaffuz paketi (`./audio/words/sprite.mp3`) statik olarak sunulur; internet üzerinden sunucu gerekmez.

## Nasıl Kullanılır?
1. **Canlı / Telefon:** GitHub Pages adresini aç ve üst sağdaki **☁️ Giriş Yap** butonundan e-posta/şifre ile hesap oluştur. Aynı hesapla PC ve telefondaki tüm ilerlemen otomatik eşleşir.
2. **Yerel (İsteğe Bağlı):** [Baslat.command](Baslat.command) dosyasına çift tıklayarak `http://localhost:8765` üzerinden de açabilirsin.
3. **Günlük 45 Dakika:**
   - **Yeni Bölüm (~15 dk):** *1. Tur: Paralel (TR Açık)* — bilmediğin kelimeye tıkla, **Aida** sesli okusun ve tekrar havuzuna eklensin.
   - **Tekrar Bölümü (~10 dk):** *2. Tur: Akış (TR Gizli)*.
   - **Gerçek Rusça Video (20 dk):** *YouTube* sekmesindeki doğrulanmış **Comprehensible Russian (A0)** videoları (1 gün arayla 2×).

## Yeni Bölüm Üretme Akışı (Yerel Python Araçları)
1. Bölüm JSON'ları `content/episodes/` içine eklenir.
2. Bölüm sesleri üretilir: `.venv/bin/python app/build_audio.py`
3. Kelime telaffuz paketi güncellenir: `.venv/bin/python app/build_words.py`
4. Statik katalog ve kök haritası güncellenir: `.venv/bin/python app/build_catalog.py`
5. Git ile GitHub'a gönderilir (`git add . && git commit && git push`).

İlerleme raporunu **Metin Ölç & Kelime Havuzu → İlerlemeyi İndir (JSON)** butonundan indirip Bölüm 4–8 için Antigravity'ye verebilirsin.
