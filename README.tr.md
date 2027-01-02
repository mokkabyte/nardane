<p align="center"><img src="docs/logo.svg" width="112" alt=""></p>
<h1 align="center">Nardane: bütün aile için soy ağacı programı</h1>
<p align="center"><em>Birden bin olur.</em></p>
<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · Türkçe</p>

Nardane, bütün ailenin birlikte kullanabileceği, ücretsiz ve açık kaynaklı bir soy ağacı programıdır. Herkes telefondan veya bilgisayardan aynı
aile ağacı üzerinde çalışır ve yalnızca kendisiyle paylaşılan bölümü görür. Örneğin eşinizin dayısı onun ailesini, sizi ve çocuklarınızı görür;
sizin anne babanızı ve kardeşlerinizi görmez. Düzenleme yetkisi olmayanlar düzeltmeleri ve fotoğrafları öneri olarak gönderir.

Nardane kendi sunucunuzda çalışır ve Türkçe, Almanca ve İngilizce dillerinde eksiksiz olarak kullanılabilir.

*Nardane*, nar tanesi demektir: Birden bin olur, tıpkı bir aile gibi.

| | |
|---|---|
| ![Doğum günleri ve en yakın aileyle ana sayfa](docs/screenshots/tr/home.webp) | ![Etkileşimli soy ağacı](docs/screenshots/tr/tree.webp) |
| ![Beş kuşak atayı gösteren yelpaze grafiği](docs/screenshots/tr/fan.webp) | <img src="docs/screenshots/tr/phone.webp" width="32%" alt="Telefonda ana sayfa"> <img src="docs/screenshots/tr/phone-family.webp" width="32%" alt="Telefonda aile görünümü, koyu tema"> |

<sub>Bütün adlar, tarihler ve resimler hayalîdir; aynı aileyi [demoda](#demoyu-deneyin) bulursunuz.</sub>

**Kurmadan göz atın:** [nardane-demo.html](https://github.com/mokkabyte/nardane/releases/latest/download/nardane-demo.html) dosyasını indirip bilgisayarda
tarayıcıyla açın. Şifre: `pomegranate-demo`. Aynı hayalî aileyi gösterir, yalnızca bakmak içindir.

## Nardane neden var? Birkaç kişisel söz

On yılı aşkın süredir aile tarihimi dijital ortamda kayda geçirmekle uğraşıyorum. Bu süre içinde hem açık kaynaklı hem de ücretli pek çok soy ağacı programı denedim. Bazılarını yıllarca kullandım. Her birinin güçlü yanları vardı, ama hiçbiri uzun vadede kişisel beklentilerimin tamamını karşılamadı.

Nardane projesine başlamamın asıl nedeni de buydu. Bilgisayar bilimleri okudum ama hiçbir zaman yazılım geliştirici olarak çalışmadım. Programlama benim için hep bir tutkuydu; sürekli yeni projelere başladım, ama ne yazık ki hiçbirini gerçekten tamamlayamadım. Yapay zekânın bugün sunduğu imkânlar sayesinde ve Claude Code’un desteğiyle, yıllardır istediğim projeyi kendim hayata geçirebildim.

Artık Nardane uygulamasını kendi ailem için kullanıyorum. Başkaları da uygulamayı şimdiden etkin olarak kullanıyor. Günlük hayatta henüz uymayan ne varsa geliştiriliyor ve iyileştiriliyor.

Nardane ile özellikle son yıllarda benimle benzer şeyler yaşamış insanlara ulaşmak istiyorum. Ama aynı zamanda, geliştirmeye zaman ayırmak zorunda kalmadan hazır bir çözüm kullanmak isteyenlere de.

Nardane uygulamasının tamamen kişinin kendi sunucusunda çalışabilmesi ve hassas aile verilerinin kişinin kendi denetiminde kalması benim için en baştan beri önemliydi.

Nardane uygulamasını kendi ihtiyaçlarına göre uyarlamak ya da kendi araçları ve yapay zekâ ajanlarıyla geliştirmek isteyen herkes, açık kaynak lisansı çerçevesinde buna içtenlikle davetlidir. Bunun için kimsenin benden izin istemesi veya bana haber vermesi gerekmez.

Yapıcı geri bildirimlere, tartışmalara, iyileştirme önerilerine ve desteğe elbette açığım.

Dileğim, Nardane ile topluluk için bir şey ortaya koymak ve belki de benim kadar uzun süredir uygun bir çözüm arayan insanları sevindirmek.

**Nardane bu insanlardan yalnızca birkaçına bile yardımcı olursa, verdiğim emek benim için şimdiden karşılığını bulmuş demektir.**

## Yapay zekâ ile geliştirildi

Nardane “vibe coding” ile geliştirildi: Fikirler ve kararlar bir insana ait, kodu ise Anthropic’in yapay zekâsı Claude yazdı. Her değişiklikte
otomatik testler çalışır, ama bu, hata olmadığını garanti etmez. Bu sizi rahatsız ediyorsa başka bir program size daha uygun olabilir, hiç sorun
değil 😉 Geri kalan herkese kapımız açık, koda eleştirel gözle bakanlara da.

## Neler yapabilir

- **Soy ağacı:** etkileşimli ağaç, aile görünümü, kişi listesi, olaylar, haritada yerler, fotoğraflar, kaynaklar ve yapılacaklar
- **Akrabalar da katılır:** Roller kimin ne yapabileceğini, profiller ağacın hangi bölümünü göreceğini belirler. Yaşayan kişiler
  gizlenebilir. İsterseniz seçtiğiniz bir kişinin yanında, kullanıcının göremediği kaç kişi daha olduğu yazar: “(+ 385 kişi daha)”, isim olmadan.
  Düzenleme izni olmayanlar düzeltme ve fotoğrafları öneri olarak gönderir
- **Hatalar geri alınabilir.** Değişiklik geçmişi kimin neyi ne zaman değiştirdiğini gösterir, bir yönetici değişiklikleri geri alabilir. Uygulama
  her içe aktarmadan önce bir yedek alır; çünkü içe aktarma ancak bu yedek geri yüklenerek geri alınabilir
- **Grafikler ve raporlar:** atalar, torunlar, kum saati, yelpaze, zaman çizelgesi; kişi raporu, aile sayfası, tam cümlelerle yaşam öyküsü,
  ata ve torun listeleri; yazdırmak ya da SVG, PNG ve HTML olarak kaydetmek için
- **Araçlar:** iki kişi arasındaki akrabalık, tutarlılık denetimi, yinelenen kayıtlar, istatistikler, takviminiz için doğum günleri
- **Şifreli tek dosya:** interneti olmayan akrabalar için soy ağacı, bkz. [Çevrimdışı dosya](#çevrimdışı-dosya)
- **İsterseniz yapay zekâ erişimi:** seçtiğiniz bir yapay zekâ programı ağaca bakar, öneri gönderir veya geri alabileceğiniz değişiklikler yapar.
  Başlangıçta kapalıdır, hiçbir şeyi silmez, en iyisi kendi bilgisayarınızdaki bir modeldir, bkz. [yapay zekâ erişimi](docs/AI-ACCESS.md) (İngilizce)
- **GEDCOM** içe ve dışa aktarma: Verileriniz girebilir, istediğinizde geri de çıkabilir
- **Almanca, İngilizce, Türkçe;** açık ve koyu tema; telefon, tablet ve bilgisayar için
- **Küçük:** tek Node süreci, tek SQLite dosyası, başka bağımlılık yok, derleme yok. Reklam yok, izleme yok, bulut yok

## Hızlı başlangıç

Sürekli açık kalan ve [Docker](https://docs.docker.com/get-docker/) kurulu bir bilgisayar yeterli. İmaj amd64 ve arm64 için hazırlanır.

```sh
docker run -d --name nardane --restart unless-stopped --stop-timeout 60 \
  -p 5195:5195 -v nardane:/data ghcr.io/mokkabyte/nardane:latest
```

Ardından `http://<bilgisayarın adresi>:5195` adresini açın; aynı bilgisayarda <http://localhost:5195>.

**İlk yönetici.** Henüz hiç hesap yokken sayfa bir kurulum kodu sorar. Kod sunucunun günlüğünde yazar:

```sh
docker logs nardane
```

Varsayılan şifre yoktur: Yeni bir kurulumu ancak sunucunuzun günlüğünü okuyabilen biri devralabilir. Kod her başlangıçta değişir ve ilk hesap
açılınca geçersiz olur.

Sonra *İçe aktarma ve ayarlar* altında ağacınıza bir ad verin, ilk kişiyi ekleyin veya bir GEDCOM dosyasını içe aktarın ve *Kullanıcılar ve
profiller* altında ailenizi davet edin. E-posta kurulu değilse daveti iletebileceğiniz bir bağlantı olarak alırsınız. Bağlantı, uygulamayı sizin
açtığınız adresi içerir. Bu yüzden davet etmeden önce uygulamayı `localhost` ile değil, ailenizin kullanacağı adresle açın veya `APP_URL` değerini
verin, bkz. [HTTPS](#https).

### Docker Compose ile

[`docker-compose.yml`](docker-compose.yml) dosyasını boş bir klasöre koyun, gerekirse ayarlarınızı `.env` olarak ekleyin (şablon:
[`.env.example`](.env.example)), sonra:

```sh
docker compose up -d
docker compose logs     # kurulum kodunu gösterir
```

İki yol da aynı veri birimini (`nardane`) kullanır; birinden diğerine geçebilirsiniz.

### Demoyu deneyin

```sh
docker run --rm --name nardane-demo -p 5196:5195 -e FT_DEMO=1 ghcr.io/mokkabyte/nardane:latest
```

Birçok ülkeden hayalî bir aile: <http://localhost:5196>. Hesaplar giriş sayfasında yazar. Demo e-posta göndermez; durdurduğunuzda
verileri de silinir. Onu internete açmayın: Herkes yönetici olarak giriş yapabilir.

### Docker olmadan

Node 22.13 veya daha yenisi gerekir. Kurulacak ya da derlenecek bir şey yoktur.

```sh
git clone https://github.com/mokkabyte/nardane.git && cd nardane
npm start               # http://localhost:5195, veriler ./data içinde
```

Kurulum kodu terminalde görünür. Bu durumda uygulamaya yalnızca bu bilgisayardan ulaşılır. `HOST=0.0.0.0` onu ağınıza açar.
`npm run demo` bunun yerine demoyu `./.tmp/demo` içindeki kendi verileriyle başlatır.

Güncellemek için uygulamayı durdurun (Ctrl+C), sonra `git pull` ve `npm start` çalıştırın.
[Yedekleme](#yedekleme-geri-yükleme-güncelleme-taşıma) altındaki komutlar Docker içindir. Burada yedekler `./data/backups` içindedir; uygulama
durmuşken bir yedeği şöyle geri yüklersiniz:

```sh
node lib/backup.mjs restore data/backups/<arşiv>.tar.gz
```

## HTTPS

Uygulamaya ev ağınızın dışından ulaşılacaksa şifreler ve aile verileri HTTPS ile korunmalıdır. Nardane yalnızca HTTP konuşur; önünde
sertifikayı taşıyan bir ters vekil sunucu (reverse proxy) bekler. Uygulamanın iki şeyi bilmesi gerekir:

| Ayar | Anlamı |
|---|---|
| `APP_URL=https://tree.example.org` | Ailenizin kullandığı adres. Uygulamanın gönderdiği veya gösterdiği bütün bağlantılarda bu adres yer alır; oturum çerezi de artık yalnızca HTTPS ile gönderilir |
| `FT_TRUST_PROXY=…` | Vekil sunucunun uygulamaya ulaştığı adres veya ağ. Uygulama ziyaretçileri ancak böyle birbirinden ayırabilir ve şifre deneyenleri yavaşlatabilir. **Bu ayar olmazsa tüm ziyaretçileri tek kişi sanır ve bir yabancı birkaç yanlış şifreyle herkesi dışarıda bırakabilir.** Docker ile, vekil sunucu aynı bilgisayarda veya bir Docker ağındaysa: `172.16.0.0/12`. Docker olmadan, vekil sunucu aynı bilgisayardaysa: `1` |

Vekil sunucu aynı bilgisayardaysa portu yalnızca o bilgisayara açın: `-p 127.0.0.1:5195:5195`, Compose ile `PUBLISH=127.0.0.1:5195`. Yoksa
şifresiz porta ağınızdan ulaşılmaya devam eder.

Caddy sertifikayı kendisi alır:

```
tree.example.org {
    reverse_proxy 127.0.0.1:5195
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name tree.example.org;
    # ssl_certificate …; ssl_certificate_key …;
    client_max_body_size 200m;            # fotoğraflar ve videolar
    location / {
        proxy_pass http://127.0.0.1:5195;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Uygulamanın kendine ait bir adresi olmalıdır (`tree.example.org`); `example.org/tree` gibi bir alt klasör çalışmaz.

## E-posta (isteğe bağlı)

`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` ve `APP_URL` değerlerini verin. Uygulama o zaman davetleri, giriş bağlantılarını ve yeni
şifre bağlantılarını gönderir, yöneticilere haber verir (yeni öneriler, başarısız yedeklemeler, bir yöneticinin yeni bir cihazda giriş yapması) ve
isterseniz ayda bir aile mektubu yollar. E-posta olmadan geri kalan her şey yine çalışır; uygulama bağlantıları iletmeniz için yöneticilere gösterir.

Hiçbir yöneticinin giriş yapmak için kullanmadığı bir posta kutusu seçin. Şifresi sunucuda durur ve onu bilen biri oraya bir giriş bağlantısı gönderilmesini isteyebilir.

465 numaralı port baştan şifrelidir (TLS), 587 STARTTLS kullanır. Uygulama şifrelenmemiş bir bağlantı üzerinden asla şifre göndermez.

Gönderim artık çalışmıyorsa, örneğin posta kutusunun şifresi değiştiyse, yöneticiler ana sayfada bir not görür. Kontrol etmek için: *İçe aktarma ve
ayarlar → Bildirimler → Bana deneme e-postası*.

**Tek yöneticinin şifresi unutuldu ve e-posta da kurulu değil mi?** Sunucuda komut çalıştırabilen biri şöyle bir bağlantı oluşturabilir:

```sh
docker exec nardane node lib/reset-link.mjs siz@example.org
```

`APP_URL` verilmemişse bu bağlantıdaki `localhost` yerine sunucunuzun adresini yazın.

## Yedekleme, geri yükleme, güncelleme, taşıma

**Yedekleme.** Bir şey değiştiyse uygulama her gece 03:15’te veritabanını ve bütün fotoğrafları `/data/backups` altında tek bir arşive yazar, arşivi
yeniden açıp denetler. 14 günlük ve 8 haftalık yedek saklanır. Yöneticiler *İçe aktarma ve ayarlar → Yedekler* altında bunları görür, indirebilir ve hemen yeni
bir yedek alabilir.

Bu yedekler verilerinizle aynı disktedir. **Onları düzenli olarak başka bir aygıta kopyalayın,** örneğin sunucuda günlük bir görevle:

```sh
#!/bin/sh
# Yedekleri başka bir diske kopyalar ve zamanı not eder; kopya eskirse uygulama uyarır
# Her gün 04:30, crontab satırı: 30 4 * * * /usr/local/bin/nardane-copy.sh >>/var/log/nardane-offsite.log 2>&1
set -e
mkdir -p /mnt/baska-disk/nardane
docker cp nardane:/data/backups/. /mnt/baska-disk/nardane/
docker exec nardane sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > /data/backups/.offsite'
```

**Geri yükleme.** Yalnızca sunucuda ve uygulama durmuşken yapılır. Mevcut durum silinmez, bir kenara konur (`/data/.before-restore-…`).

```sh
docker exec nardane ls /data/backups
docker stop nardane
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/<arşiv>.tar.gz
docker start nardane
```

**Güncelleme.** Uygulama açılışta veritabanını yalnızca eklemelerle yeni sürüme getirir. Önce bir yedek alın (*Şimdi yedekle*), çünkü eski bir
sürüme dönüş garanti değildir. Yenilikler uygulamada *Yenilikler* altında ve [CHANGELOG](CHANGELOG.md) dosyasında yazar.

```sh
docker pull ghcr.io/mokkabyte/nardane:latest
docker stop nardane && docker rm nardane
# sonra ilk seferki “docker run” komutunun aynısı; verileriniz birimde durur
```

Compose ile: `docker compose pull && docker compose up -d`.

**Başka bir sunucuya taşıma.** Nardane uygulamasını yeni sunucuda yukarıdaki gibi bir kez başlatıp durdurun, arşivi birime kopyalayın ve geri
yükleyin:

```sh
docker stop nardane
docker run --rm -i --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  sh -c 'mkdir -p /data/backups && cat > /data/backups/tasima.tar.gz' < <arşiv>.tar.gz
docker run --rm --network none --volumes-from nardane ghcr.io/mokkabyte/nardane:latest \
  node lib/backup.mjs restore /data/backups/tasima.tar.gz
docker start nardane
```

**Birim yerine kendi klasörünüz.** Uygulama root olarak değil, sıradan bir kullanıcı (1000:1000) olarak çalışır. Bağladığınız klasör ona ait
olmalıdır: `mkdir data && sudo chown 1000:1000 data`, sonra `-v "$PWD/data:/data"`.

## GEDCOM dosyasını içe aktarma

GEDCOM (`.ged`), soy ağacı programlarının veri alışverişinde kullandığı biçimdir. *İçe aktarma ve ayarlar → GEDCOM içe aktar*:

- **Ekle:** dosyadaki kişileri mevcutların yanına koyar. Uygulama önce bunlardan kaçını muhtemelen zaten tanıdığını söyler
- **Tümünü değiştir (sıfırdan):** mevcut verileri kaldırır, yalnızca dosyadakileri alır

İkisi de önce bir yedek alır. 5.5.1 sürümü okunur; ANSEL, ANSI veya Macintosh kodlamalı eski dosyalar da buna dahildir.

**Fotoğraflar.** GEDCOM dosyasında fotoğraflar değil, yalnızca yolları bulunur. Dosyayı bir metin düzenleyicide açıp `FILE` geçen satırlara bakın:

- **Göreli yollar,** örneğin `resimler/nine.jpg` veya `..\resimler\nine.jpg`: Uygulama ikisini de medya klasöründe `resimler/nine.jpg` olarak arar.
  `resimler` klasörünü, büyük ve küçük harfler dosyadakiyle aynı olacak biçimde oraya kopyalayın; fotoğraflar görünür:
  ```sh
  tar -C <içinde resimler bulunan klasör> -cf - resimler | docker exec -i nardane tar -xf - -C /data/media
  ```
- **Başka bir bilgisayarın yolları,** örneğin `C:\Fotograflar\nine.jpg`, bulunamaz. Bu fotoğrafları uygulamada ekleyin

O zamana kadar kişilerde adlarının baş harfleri, öteki resimlerin yerinde gri bir simge görünür. Başka nelerin uyuşmadığını *Tutarlılık denetimi*
gösterir.

## Ayarlar

Bütün ayarlar isteğe bağlı ortam değişkenleridir: `docker run` ile `-e AD=değer`, Compose ile `.env` dosyasında.
Değiştirilen değerler ancak yeni bir konteynerde geçerli olur, `docker restart` yetmez: Compose ile `docker compose up -d`, Compose
kullanmıyorsanız `docker stop nardane && docker rm nardane` ve ardından yeni değerlerle `docker run`.

| Değişken | Varsayılan | Anlamı |
|---|---|---|
| `APP_URL` | – | Ailenizin kullandığı adres, örn. `https://tree.example.org`. E-postalardaki bağlantılar için gerekli; verilmezse davetler sizin açtığınız adresi içerir |
| `TZ` | `UTC` | Gece yedeklemesi ve aile mektubu için saat dilimi, örn. `Europe/Istanbul` |
| `FT_TRUST_PROXY` | – | Ters vekil sunucunun adresleri veya ağları, virgülle ayrılır. `1` = aynı bilgisayardaki vekil sunucu, yalnızca Docker olmadan |
| `FT_SECURE_COOKIE` | otomatik | `1` = `https` ile başlayan `APP_URL` olmasa da oturum çerezini yalnızca HTTPS ile gönder |
| `FT_ALLOWED_HOSTS` | – | `APP_URL` yoksa: “Şifremi unuttum” bağlantısının gönderilebileceği sunucu adları |
| `FT_ADMIN_EMAIL`, `FT_ADMIN_PASSWORD`, `FT_ADMIN_NAME` | – | İlk yöneticiyi kurulum kodu olmadan oluşturur. Yalnızca hiç kullanıcı yokken geçerlidir |
| `FT_TILE_URL` | OpenStreetMap | Harita resimleri, örn. `https://tiles.example.org/{z}/{x}/{y}.png`. `0` = harita yok |
| `FT_TILE_ATTRIBUTION` | OpenStreetMap katkıcıları | Harita hizmetinin istediği kaynak bilgisi; bağlantılar HTML olarak (`<a href="https://…">…</a>`) |
| `FT_GEOCODER_URL` | OpenStreetMap | *Koordinatları bul* için arama adresi, Nominatim ile uyumlu, örn. `https://geo.example.org/search`. `0` = arama yok |
| `FT_DEMO` | – | `1` = boş veri klasörünü hayalî bir aileyle doldur |
| `FT_MEMBER_UPLOAD_MB` | `50` | Bir akrabanın yükleyebileceği en büyük dosya (yöneticiler: 200 MB) |
| `FT_MEMBER_QUOTA_MB` | `2048` | Akraba başına yükleme alanı |
| `FT_BACKUPS` | açık | `0` = gece yedeklemesi ve yedekleme uyarıları yok |
| `FT_MIN_FREE_MB` | `500` | Boş alan bunun altına inince yöneticiler e-posta alır |
| `FT_DIGEST` | açık | `0` = aile mektubunu ve günlük özeti hiç gönderme. Açıkken uygulamadaki ayarlar belirler |
| `FT_MCP` | kapalı | `/mcp` adresinde MCP ile yapay zekâ erişimi. `1` = yalnızca `FT_TRUST_PROXY` içindeki vekil sunucu üzerinden HTTPS ile veya Docker olmadan aynı bilgisayardan. `http` = ek olarak kendi ağınızdan şifrelenmeden; o zaman ağdaki her cihaz okuyabilir. Her anahtarı bir yönetici uygulamada oluşturur ve orada açar, bkz. [yapay zekâ erişimi](docs/AI-ACCESS.md) (İngilizce) |
| `SMTP_HOST` | – | Posta sunucusu. Boş = e-posta yok |
| `SMTP_PORT` | `465` | `465` = TLS, `587` = STARTTLS |
| `SMTP_SECURE` | porta göre | `ssl`, `starttls` veya `none` (yalnızca `SMTP_PASS` olmadan) |
| `SMTP_USER`, `SMTP_PASS` | – | Posta sunucusundaki hesap |
| `SMTP_TIMEOUT` | `20000` | Milisaniye |
| `MAIL_FROM`, `MAIL_FROM_NAME` | `SMTP_USER`, `Nardane` | Gönderen |
| `HOST`, `PORT` | `127.0.0.1`, `5195` | Uygulamanın dinlediği yer. İmajda `HOST` değeri `0.0.0.0`; orada bunun yerine yayımlanan portu değiştirin |
| `FT_DATA` | `./data` | Veri klasörü. İmajda `/data` |

Compose ile iki tane daha vardır: `PUBLISH` (varsayılan `5195`) ve `IMAGE_TAG` (varsayılan `latest`).

## Çevrimdışı dosya

*İçe aktarma ve ayarlar → İnternetsiz görüntüleme*, ağacı isterseniz fotoğraflarıyla birlikte tek bir HTML dosyasına dönüştürür. Dosya sizin
seçtiğiniz bir şifreyle korunur. Çift tıklayın, şifreyi girin; alıştığınız uygulama yalnızca görüntülemek için açılır. Dosya hiçbir yere
bağlanmaz ve bilgisayarda iz bırakmaz.

Tarayıcılar yalnızca güvenli sayfalarda şifreleme yapar. Dosyayı oluşturmak için uygulamayı HTTPS ile veya sunucunun kendisinde
`http://localhost:5195` olarak açın.

Güncel tarayıcısı olan bilgisayarlar içindir; telefondaki dosya önizlemeleri onu çalıştırmaz. Şifreyi ayrı gönderin ve verdiğiniz bir dosyayı geri
alamayacağınızı unutmayın. Ayrıntılar (İngilizce): [docs/OFFLINE-FILE.md](docs/OFFLINE-FILE.md).

## Gizlilik

Bir soy ağacı kişisel veri içerir; özellikle de **yaşayan** ve belki bundan haberi olmayan insanlar hakkında.

- Yaşayan akrabalara, adlarından fazlasını girmeden önce sorun ve haklarında kayıtlı olanlara erişmelerini sağlayın
- Yaşayanları, görmesi gerekmeyenlerden gizleyin (profilde *Yaşayanları gizle*) ve dışa aktarmalara girmemesi gereken
  kişileri *Gizli* olarak işaretleyin; onları dışa aktarmaya ancak bir yönetici ekleyebilir (erişimi olan akrabalar onları yine görür)
- Aile içindeki tamamen özel kullanım birçok ülkede veri koruma yasalarının dışındadır. Ağacı herkese açmak ise değildir
- Bir yapay zekâ programına erişim verirseniz programın okuduğu her şeyi arkasındaki model de okur. İnternetteki bir hizmette bu başka bir şirkettir
- Uygulama girişleri ve indirmeleri cihazın internet adresiyle birlikte 90 gün saklar. Bu listeyi yalnızca yöneticiler görür
- Giriş yapmadan hiçbir şey görülmez ve arama motorlarından dışarıda kalmaları istenir. Sunucuyu işleten kişi oradaki her şeyi okuyabilir

Tarayıcı yalnızca üç durumda başka hizmetlere bağlanır. *Yerler* bölümü **haritayı** yükler: Leaflet harita kitaplığını unpkg.com adresinden, harita
resimlerini OpenStreetMap’ten. İkisi de ziyaretçinin IP adresini, OpenStreetMap ayrıca haritanın görünen bölümünü öğrenir. Bir yeri düzenleyen kişi
*Koordinatları bul* düğmesine tıklarsa yerin adı OpenStreetMap aramasına gider. Harita ve arama başka bir hizmete çevrilebilir veya kapatılabilir,
bkz. [Ayarlar](#ayarlar) altında `FT_TILE_URL` ve `FT_GEOCODER_URL`. İçe aktarılan bir GEDCOM dosyası internetteki bir resme işaret ediyorsa resim
oradan yüklenir. Uygulama kimseye bilgi göndermez, güncelleme aramaz, ziyaretçi saymaz.

## Sınırlar

Geç fark etmeyesiniz diye:

- Bir kurulumda bir soy ağacı bulunur
- Testlerde yaklaşık 900 kişilik hayalî ağaçlar kullanılır; daha büyükleri denenmedi. Tarayıcı görünen ağacın tamamını bir kerede yükler; binlerce
  kişide özellikle telefonda büyük olasılıkla yavaşlar
- Chromium’da, çevrimdışı dosya ayrıca Firefox’ta otomatik olarak sınanır. Safari ve iPhone düzenli olarak sınanmaz
- Bir ailede “baba” ve “anne” yerlerinde en çok iki ebeveyn bulunur. Aynı cinsiyetten çiftler girilebilir, ama ebeveyn olarak bu iki sözcüğün
  altında görünürler
- İki adımlı giriş henüz yok. İnternetten erişim için uzun şifreler kullanın veya uygulamayı bir VPN’in arkasına koyun
- Doğum günleri takviminize indirilen bir dosya olarak girer; kendini güncelleyen bir abonelik yoktur
- Büyük grafikler en çok A1 boyutunda tek sayfaya yazdırılır, birkaç sayfaya bölünmez
- Uygulama boş zamanlarda geliştirilir; destek sözü verilmez

## Geliştirme ve testler

```sh
npm run demo                                          # hayalî aileyle http://localhost:5195
npm test                                              # yaklaşık bir dakika
npm install --no-save playwright-core && npx playwright-core install --with-deps chromium && npm test    # tarayıcı testleriyle birlikte
```

`--with-deps`, Linux’ta eksik sistem kitaplıklarını kurar ve bunun için şifrenizi sorar.

Düz JavaScript modülleri; çatı yok, derleme adımı yok. Neyin nerede olduğunu [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), erişimin nasıl
işlediğini [docs/PERMISSIONS.md](docs/PERMISSIONS.md) anlatır (ikisi de İngilizce). Arayüzün kaynak metinleri ve koddaki açıklamalar Almancadır.
Gerisi [CONTRIBUTING.md](CONTRIBUTING.md) dosyasında.

Bundan sonra nelerin gelebileceği ve nelerin planlanmadığı [yol haritasında](ROADMAP.md) yazıyor (İngilizce).

Bir güvenlik açığı mı buldunuz? Lütfen gizli olarak bildirin, bkz. [SECURITY.md](SECURITY.md).

## Lisans

Telif hakkı © 2026 mokkabyte ve katkıda bulunanlar. [GNU Affero Genel Kamu Lisansı](LICENSE) 3. sürümü veya sonrası altında özgür
yazılım: Kullanabilir, inceleyebilir, değiştirebilir ve paylaşabilirsiniz. Değiştirilmiş bir sürümü başkalarına ağ üzerinden sunarsanız onlara
kaynak kodunu da sunmalısınız; adresini `public/js/marke.js` dosyasına (`QUELLTEXT`) yazın. Program hiçbir garanti verilmeden sunulur.

Harita: [Leaflet](https://leafletjs.com) (BSD-2-Clause), harita verileri © [OpenStreetMap](https://www.openstreetmap.org/copyright) katkıcıları.
Bkz. [THIRD-PARTY.md](THIRD-PARTY.md).
