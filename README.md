# Vokal Monitör

Öğretmen ve öğrenci için canlı ses perdesi takibi. Kurulum, üyelik, sunucu ve derleme adımı yoktur; klasör olduğu gibi yayınlanır.

## Derste kullanım

1. Öğretmen sayfayı açıp **Derse başla**’ya basar. Oda bu tarayıcıda hep aynı kalır; davet linki her derste ve her öğrencide geçerlidir.
2. Öğrenci linki açar, kulaklığı olup olmadığını seçer, **Derse katıl**’a basar, mikrofona izin verir. Konuşma hemen başlar; kamera sağ üstteki düğmeyle açılır.
3. Öğretmen ekrandaki piyanodan, bilgisayar klavyesinden (A S D F G H J K L Ş İ beyaz, W E T Y U O P siyah tuşlar; Z / X kalın / ince sesler) ya da MIDI klavyeden nota çalar; son çalınan nota hedef olur.

Bilinmesi gerekenler:

- Araç kullanılırken **Meet kapalı olmalı**; iki görüşme mikrofonu paylaşamaz ve yankı yapar.
- **Kablolu kulaklık** en iyi sonucu verir; öğrencinin sesi o zaman hiç işlenmeden gider. Kulaklık yoksa yankı bastırma açılır ve ölçüm nota susunca başlar.
- Nota çalınırken öğretmenin mikrofonu kısılır; piyano öğrenciye ikinci kez, gecikmeli gitmez.
- Oda iki kişiliktir. Başka bir öğrenci erken gelirse sırada bekler, yer açılınca bağlanır.
- **MIDI** için öğretmen bilgisayarda Chrome, Edge ya da Firefox kullanmalı.
- “Tam tonda” aralığı ±20 senttir (`js/music.js`, `tol`). Oktav önemsizdir: kalın Do verildiğinde ince Do söylemek de doğrudur.
- **Akor:** Birlikte basılan (ya da birlikte tutulan) 2–6 nota tek çalışma olur; öğrenci kalından inceye söyler. Ses yaklaşık 0,35 sn tam tonda tutulunca sayılır, sıradakine geçince ilerler. Fareyle akor için Shift basılı tutulur. Kurallar `js/sequence.js` içindedir.
- Grafik susunca durur; son denemeler ve ortalama sonuçları ekranda kalır.

## Nasıl çalışır

- Notanın sesi ağdan gönderilmez; yalnızca “La4 çalındı” bilgisi gider, ses öğrencinin cihazında üretilir.
- Perde öğrencinin cihazında, ses ağa çıkmadan ölçülür (YIN, AudioWorklet). Ağ sesi bozsa da ölçüm etkilenmez.
- Nota, perde, konuşma ve görüntü tek bir WebRTC bağlantısıyla doğrudan cihazdan cihaza gider; hiçbir yerde kaydedilmez.
- Cihazlar birbirini herkese açık MQTT aracılarıyla (EMQX, HiveMQ, Mosquitto) bulur; içerik oda kodundan türetilen anahtarla şifrelenir. Aracılar kesintisizlik garantisi vermez (`js/link.js`, `BROKERS`).
- Doğrudan bağlantıya izin vermeyen ağlarda nota ve grafik aracılar üzerinden sürer, **ses ve görüntü gelmez**. Bunun çözümü `js/link.js` içindeki `ICE` listesine bir TURN sunucusu eklemektir.

## Piyano sesi

Salamander Grand Piano, Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Ayrıntı: `piano/LICENSE.txt`.

## Geliştirme

```bash
npm run dev
```

`http://localhost:5173` adresini aç. Testler: `npm test`
