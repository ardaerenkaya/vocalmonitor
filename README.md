# Vokal Monitör

Öğretmen ve öğrenci için canlı ses perdesi takibi. Kurulum, üyelik, sunucu ve derleme adımı yoktur; klasör olduğu gibi yayınlanır.

## Derste kullanım

1. Öğretmen sayfayı açıp **Derse başla**’ya basar. Oda bu tarayıcıda hep aynı kalır; davet linki her derste ve her öğrencide geçerlidir.
2. Öğrenci linki açar, kulaklığı olup olmadığını seçer, **Derse katıl**’a basar, mikrofona izin verir. Konuşma hemen başlar; kamera sağ üstteki düğmeyle açılır.
3. Öğretmen nota ya da akor çalar; bu yeni sorudur. Ekrandaki piyano, bilgisayar klavyesi (A S D F G H J K L Ş İ beyaz, W E T Y U O P siyah tuşlar; Z / X kalın / ince sesler) ya da MIDI klavye kullanılabilir.
4. Öğrenci sınırsız dener. Ekranda yeşil çizgi hedef, top kendi sesidir. Sesi yaklaşık yarım saniye tam tonda tutunca soru kapanır ve yeni soruya kadar hiçbir şey ölçülmez.

Soru kuralları:

- **Akor:** Birlikte basılan (ya da birlikte tutulan) 2–6 nota tek sorudur; kalından inceye söylenir, her ses doğru olunca sıradakine geçilir. Fareyle akor için Shift basılı tutulur.
- **İpucu:** Soru açıkken sorudaki notaları yeniden çalmak soruyu değiştirmez. Öğrenci de “Tekrar dinle”ye basabilir.
- **Başka nota çalmak** ya da “Soruyu geç” açık soruyu bırakır. Soru doğru bilindikten sonra çalınan her nota yeni sorudur.
- Oktav önemsizdir: kalın Do verildiğinde ince Do söylemek de doğrudur. “Tam tonda” payı ±30 senttir (`js/music.js`, `TOLERANCE`).
- Konuşma nota sayılmaz: yalnızca bir yerde duran ses gösterilir. Öğretmen konuşurken öğrencide ses dalgası görünür.

Bilinmesi gerekenler:

- Araç kullanılırken **Meet kapalı olmalı**; iki görüşme mikrofonu paylaşamaz ve yankı yapar.
- **Kablolu kulaklık** en iyi sonucu verir. Kulaklık yoksa yankı bastırma açılır; nota çalarken ve öğretmen konuşurken ölçüm durur.
- Nota çalınırken öğretmenin mikrofonu kısılır; piyano öğrenciye ikinci kez, gecikmeli gitmez.
- Oda iki kişiliktir. Başka bir öğrenci erken gelirse sırada bekler, yer açılınca bağlanır.
- **MIDI** için öğretmen bilgisayarda Chrome, Edge ya da Firefox kullanmalı.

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
