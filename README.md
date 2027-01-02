# Vokal Monitör

Öğretmen ve öğrenci için canlı ses perdesi takibi. Kurulum, üyelik, sunucu ve derleme adımı yoktur; klasör olduğu gibi yayınlanır.

## Derste kullanım

1. Öğretmen sayfayı açıp **Derse başla**’ya basar. Çıkan davet linkini öğrenciye gönderir; link o ders için geçerlidir.
2. Öğrenci linki açar, kulaklığı olup olmadığını seçer, **Derse katıl**’a basar, mikrofona izin verir. Konuşma hemen başlar; kamera sağ üstteki düğmeyle açılır.
3. Öğretmen nota ya da akor çalar; bu yeni sorudur. Ekrandaki piyano, bilgisayar klavyesi (A S D F G H J K L Ş İ beyaz, W E T Y U O P siyah tuşlar; Z / X kalın / ince sesler) ya da MIDI klavye kullanılabilir.
4. Öğrenci sınırsız dener. Ekranda yeşil çizgi hedef, top kendi sesidir. Sesi yaklaşık yarım saniye tam tonda tutunca soru kapanır ve yeni soruya kadar hiçbir şey ölçülmez.

Soru kuralları:

- **Akor:** Birlikte basılan (ya da birlikte tutulan) 2–6 nota tek sorudur; kalından inceye söylenir, her ses doğru olunca sıradakine geçilir. Fareyle akor için Shift basılı tutulur.
- **İpucu:** Soru açıkken sorudaki notaları yeniden çalmak soruyu değiştirmez. Öğrenci de “Tekrar dinle”ye basabilir.
- **Başka nota çalmak** ya da “Soruyu geç” açık soruyu bırakır. Soru doğru bilindikten sonra çalınan her nota yeni sorudur.
- Oktav önemsizdir: kalın Do verildiğinde ince Do söylemek de doğrudur. “Tam tonda” payı ±40 senttir (`js/music.js`, `TOLERANCE`).
- Konuşma nota sayılmaz: yalnızca bir yerde duran ses gösterilir. Öğretmen konuşurken öğrencide ses dalgası görünür.

### Ritim

Öğretmen **Ritim sor**’a basıp kalıbı elleriyle alkışlar; durunca (ya da **Bitir**’e basınca) soru öğrenciye gider. Öğrenci alkışlayarak tekrar eder. Ekranda eksik, fazla, erken ya da geç gelen alkış gösterilir; deneme sınırsızdır, doğru olunca soru kapanır. “Ritmi çal” ve “Tekrar dinle” kalıbı iki tarafta da tam zamanında çalar.

- Alkış, alkışlayanın cihazında, sesin örnek sayacıyla ölçülür (`js/clap-worklet.js`); ağ gecikmesi sonucu etkilemez. Konuşma, şarkı ve piyano alkış sayılmaz.
- Kalıp biraz daha yavaş ya da hızlı çalınabilir; aralıklara göre tolerans 55–140 ms’dir (`js/rhythm.js`, `slack`, `PACE`).
- Mac’te mikrofon modu “Ses Yalıtımı” ise alkışlar silinebilir; menü çubuğundan “Standart” seçilmeli.

## Tek başına çalışma

Giriş ekranında **Tek başına çalış** (doğrudan link: `#calis`). Bağlantı kurulmaz, ses cihazdan çıkmaz.

- **Serbest:** söylenen notanın adı, tam tonda / pes / tiz. Piyanodan seçilen nota hedef olur.
- **Nota:** çalınan notayı tekrar etme. **Do’dan:** yalnızca Do çalınır, istenen nota ona göre bulunur.
- **Ritim:** çalınan kalıbı alkışlama. **Aralık:** en kalın ve en ince ses; cihazda saklanır, sorular bu aralıktan gelir.

## Mikrofon, kamera, hoparlör seçimi

Giriş, ders ve çalışma ekranlarındaki ayar düğmesinden seçilir ve hatırlanır. Seçilen cihaz takılı değilse tarayıcının varsayılanı kullanılır. Hoparlör seçimi yalnızca destekleyen tarayıcılarda görünür.

## Bilinmesi gerekenler

- Araç kullanılırken **Meet kapalı olmalı**; iki görüşme mikrofonu paylaşamaz ve yankı yapar.
- **Kablolu kulaklık** en temiz sesi verir. Kulaklık seçili olsun olmasın hoparlörden dönen nota ya da öğretmen sesi cevap sayılmaz (`js/sequence.js`, `Gate`). Öğrencinin sesi mikrofona notadan belirgin güçlü geliyorsa nota sürerken de ölçülür.
- **Her derste yeni oda kodu** verilir; öğrenciye o dersin linki gönderilir. Ders sırasında sayfa yenilenirse “Derse devam et” aynı odaya döndürür (10 dakika içinde, aynı sekmede).
- Nota çalınırken öğretmenin mikrofonu kısılır; piyano öğrenciye ikinci kez, gecikmeli gitmez.
- Oda iki kişiliktir. Başka bir öğrenci erken gelirse sırada bekler, yer açılınca bağlanır.
- **MIDI** için öğretmen bilgisayarda Chrome, Edge ya da Firefox kullanmalı.

## Nasıl çalışır

- Notanın sesi ağdan gönderilmez; yalnızca “La4 çalındı” bilgisi gider, ses öğrencinin cihazında üretilir.
- Perde öğrencinin cihazında, ses ağa çıkmadan ölçülür (YIN, AudioWorklet). Ağ sesi bozsa da ölçüm etkilenmez.
- Nota, perde, konuşma ve görüntü tek bir WebRTC bağlantısıyla doğrudan cihazdan cihaza gider; hiçbir yerde kaydedilmez.
- Cihazlar birbirini herkese açık MQTT aracılarıyla (EMQX, HiveMQ, Mosquitto) bulur; içerik oda kodundan türetilen anahtarla, ses/görüntü/ölçüm akışı ayrıca her bağlantıda yenilenen ortak bir anahtarla (ECDH) şifrelenir. Aracılar kesintisizlik garantisi vermez (`js/link.js`, `BROKERS`).
- Doğrudan bağlantıya izin vermeyen ağlarda konuşma (`js/voice.js`) ve kamera (`js/relay-video.js`, 320 piksel, ~12 kare/sn) da aracılar üzerinden, sıkıştırılmış ve şifreli gider. Öğretmen ekranında “yedek hat” yazar. EMQX saniyede ~10 paketten fazlasını attığı için akışlar tek pakette toplanır (`BROKERS`, `gap`). Tam kalite görüntü için `ICE` listesine bir TURN sunucusu eklenebilir.

## Piyano sesi

Salamander Grand Piano, Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Ayrıntı: `piano/LICENSE.txt`.

## Geliştirme

```bash
npm run dev
```

`http://localhost:5173` adresini aç. Testler: `npm test`
