# 🃏 Batak Online

Arkadaşlarınla internetten oynayabileceğin, **oda kurmalı**, gerçek zamanlı Batak.
İçinde **Normal (İhaleli) Batak** ve **Gömmeli Batak** var. Kendi VDS'inde tek komutla çalışır.

## Özellikler

- **Normal (İhaleli) Batak** — 4 kişi, 13'er kart
- **Gömmeli Batak** — 4 kişi (12'şer kart) ya da 3 kişi (16'şar kart), ortada 4 kart; ihaleyi alan kozu seçip elinden 4 kart gömer, sonra ortadaki kartlar eline gelir
- **Oda sistemi** — oda kur, davet linkini paylaş (`/oda/KOD`) ya da oda koduyla katıl; şifreli ve gizli (lobide görünmeyen) oda
- **Bot** — masa dolmadıysa boş koltuklara bot ekle; oyundan çıkanın yerine bot geçer, sonradan gelen arkadaşın bot koltuğunu devralabilir
- **Oda ayarları** — el sayısı, en düşük ihale, Koz Maça (koz hep maça), hamle süresi
- **Kopma koruması** — sayfa yenilense ya da internet gidip gelse bile koltuğun korunur; geri gelene kadar yerine otomatik oynanır
- Masada **sohbet** ve hızlı mesajlar, **puan tablosu**, **son el**, **kurallar**
- **Mobil uyumlu** (dikey ve yatay), ses efektleri, "sıra sende" bildirimi
- **Hile yapılamaz** — tüm kurallar sunucuda kontrol edilir; kimse başkasının kartını ya da gömülen kartları göremez

## Hızlı deneme (kendi bilgisayarında)

[Node.js](https://nodejs.org) 18 veya üstü gerekir.

```bash
npm install
npm start
```

Tarayıcıda **http://localhost:3000** adresini aç.

---

## VDS'e kurulum

### A) Ubuntu / Debian VDS (önerilen)

SSH ile sunucuya bağlan ve şunları çalıştır:

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone https://github.com/rhymer263-netizen/Batak.git /opt/batak
cd /opt/batak
sudo bash deploy/kurulum.sh
```

Betik; Node.js'i (yoksa) kurar, bağımlılıkları yükler, `batak` adında bir **systemd servisi** oluşturur
(sunucu yeniden başlasa da oyun otomatik açılır) ve açıksa `ufw` güvenlik duvarında portu açar.
Sonunda adresi yazar: **http://SUNUCU_IP:3000**

> Depo gizliyse (private) `git clone` GitHub kullanıcı adı ve
> [kişisel erişim anahtarı (token)](https://github.com/settings/tokens) ister. Alternatif olarak
> dosyaları WinSCP/FileZilla ile `/opt/batak` klasörüne yükleyip aynı `kurulum.sh` komutunu çalıştırabilirsin.

**Kurulum seçenekleri:**

| Komut | Sonuç |
| --- | --- |
| `sudo bash deploy/kurulum.sh` | `http://SUNUCU_IP:3000` |
| `sudo bash deploy/kurulum.sh --port 80` | `http://SUNUCU_IP` (port yazmadan) |
| `sudo bash deploy/kurulum.sh --alan-adi batak.ornek.com` | nginx ile `http://batak.ornek.com` |
| `sudo bash deploy/kurulum.sh --alan-adi batak.ornek.com --ssl --eposta sen@ornek.com` | nginx + ücretsiz SSL ile `https://batak.ornek.com` |

Alan adı kullanacaksan önce alan adının **A kaydını** VDS'in IP adresine yönlendir.

**Sık kullanılan komutlar:**

```bash
systemctl status batak        # çalışıyor mu?
journalctl -u batak -f        # canlı kayıtlar
sudo systemctl restart batak  # yeniden başlat
sudo bash deploy/guncelle.sh  # yeni sürümü çek ve yeniden başlat
```

> VDS sağlayıcının panelinde ayrı bir güvenlik duvarı varsa 3000 (ya da 80/443) portunu orada da açmayı unutma.

### B) Windows VDS

1. [nodejs.org](https://nodejs.org) adresinden **LTS** sürümünü kur.
2. Projeyi indir (GitHub'da **Code → Download ZIP**) ve örneğin `C:\batak` klasörüne çıkar.
3. **`baslat.bat`** dosyasına çift tıkla. İlk açılışta gerekli paketleri kendisi kurar.
4. Portu dışarıya aç (Yönetici olarak açılmış Komut İstemi'nde):
   ```bat
   netsh advfirewall firewall add rule name="Batak Online" dir=in action=allow protocol=TCP localport=3000
   ```
5. Arkadaşların **http://VDS_IP:3000** adresinden girer.

Port 80 kullanmak istersen `baslat.bat` dosyasını Not Defteri ile açıp `set PORT=3000` kısmını `set PORT=80` yap
(ve güvenlik duvarı kuralında da 80 yaz).

**RDP oturumu kapansa da çalışsın / sunucu açılınca otomatik başlasın:**
Görev Zamanlayıcı → *Görev Oluştur* → "Kullanıcı oturum açmış olsun ya da olmasın çalıştır" →
Tetikleyici: *Başlangıçta* → Eylem: *Program başlat*: `C:\Program Files\nodejs\node.exe`,
bağımsız değişken: `server\index.js`, başlangıç yeri: `C:\batak`.
(Alternatif: `npm install -g pm2` ve `pm2 start ecosystem.config.js`.)

### C) Docker

```bash
docker compose up -d --build
```

Adres: **http://SUNUCU_IP:3000** (`docker-compose.yml` içindeki `"3000:3000"` satırını `"80:3000"` yaparak 80 portundan yayınlayabilirsin).

### Ayarlar (ortam değişkenleri)

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `3000` | Sunucunun dinlediği port |
| `HOST` | `0.0.0.0` | Dinlenen adres (nginx arkasında `127.0.0.1`) |
| `TRUST_PROXY` | boş | nginx arkasındaysa `loopback` |

Sağlık kontrolü: `http://SUNUCU_IP:3000/saglik` → oda ve çevrimiçi oyuncu sayısı.

> Oyunlar sunucunun belleğinde tutulur. Sunucu yeniden başlatılırsa (ör. güncelleme) devam eden oyunlar sona erer.
> Bu yüzden sunucu **tek süreç** olarak çalışmalıdır (PM2'de cluster modu kullanmayın).

---

## Nasıl oynanır?

1. Siteye gir, masada görünecek adını yaz.
2. **Oda Kur** → oyun türünü (Normal / Gömmeli) ve ayarları seç.
3. **Davet et** (🔗) ile linki arkadaşlarına gönder; link yeni sekmede açılınca doğrudan masaya oturur.
   Arkadaşın oda kodunu ana sayfadaki kutuya da yazabilir.
4. Eksik koltuk varsa **+ Bot** ya da **Boşlara bot ekle**.
5. Oda sahibi **Oyunu Başlat**'a basar.

Telefonda kart oynamak için karta **iki kez dokun** (ilk dokunuş kartı seçer, yanlışlıkla atmayı önler).
Oynanamayan bir karta dokunursan nedenini söyler (ör. "Elinde Kupa var, renge uymak zorundasın").

## Kurallar

**Genel**
- 52 kartlık deste; büyükten küçüğe A, K, Q, J, 10 … 2. Oyun sağa doğru (saat yönünün tersine) döner.
- İhale dağıtanın sağındaki oyuncudan başlar. Herkes daha yüksek bir sayı söyler ya da pas der; pas diyen o elde ihaleye tekrar giremez.
- Herkes pas derse son oyuncu en düşük ihaleyi almak zorundadır.
- İhaleyi alan kozu seçer ve ilk kartı atar. Eli en büyük kart (ya da en büyük koz) alır; sonraki eli o açar.

**Kart atma zorunlulukları**
- Yerdeki renge uymak zorunludur; yerdeki en büyük karttan büyüğün varsa onu atmalısın (el kozla kesildiyse renge uyman yeterli).
- O renk yoksa koz atmak zorunludur; yerde koz varsa ve daha büyüğün varsa büyük koz atılır.
- Koz da yoksa istediğin kartı atarsın.
- Koz kırılmadan (biri kozla kesmeden) kozla el açılamaz; elinde sadece koz kaldıysa açabilirsin.

**Puanlama**
- İhaleyi alan, söylediği kadar ya da fazla el alırsa **aldığı el kadar** puan kazanır; alamazsa **ihale kadar** puan kaybeder (batar).
- Diğer oyuncular aldıkları el kadar puan alır. Seçilen el sayısı sonunda en yüksek puan kazanır.

**Gömmeli Batak**
- 4 kişiyle 12'şer, 3 kişiyle 16'şar kart dağıtılır; 4 kart ortada kapalı kalır.
- İhaleyi alan önce kozu seçer, sonra elinden istediği 4 kartı gömer (ortadakileri görmeden).
- Gömdükten sonra ortadaki 4 kart eline gelir ve ilk kartı o atar.
- Gömülen kartlar oyuna girmez ve el sayılmaz; el sonunda herkese gösterilir.

**Koz Maça** seçeneğinde koz her zaman maçadır, ihaleyi alan koz seçmez.

---

## Geliştirme

```bash
npm install
npm run dev   # dosya değişince sunucu yeniden başlar
npm test      # kurallar, oyun akışı, sunucu ve binlerce botlu oyun simülasyonu
```

```
server/
  index.js        sunucuyu başlatır (PORT/HOST)
  app.js          Express + Socket.IO
  lobby.js        oyuncular, oda listesi, bağlantılar
  room.js         oda: koltuklar, ayarlar, zamanlayıcılar, sohbet
  game/
    cards.js      deste, karıştırma
    rules.js      kart atma kuralları, eli kim aldı
    batak.js      oyun akışı: ihale, gömme, koz, el, puanlama
    bot.js        bot yapay zekâsı
public/           arayüz (HTML/CSS/JS, derleme gerekmez)
deploy/           kurulum ve güncelleme betikleri, nginx örneği
test/             testler
```
