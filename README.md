# Vokal Monitör

Öğretmen ve öğrenci için canlı ses perdesi takibi. Kurulum, üyelik, sunucu ve derleme adımı yoktur; klasör olduğu gibi yayınlanır.

## Derste kullanım

1. Öğretmen **Oda oluştur**’a basar, davet linkini gönderir. Adres çubuğundaki `#ogretmen=KOD` adresi yer imlerine eklenirse her derste aynı oda ve aynı link kullanılabilir (kendi adresini öğrenciye gönderme; davet linkini kullan).
2. Öğrenci linki açar, **Derse katıl**’a basar, mikrofona izin verir.
3. Öğretmen piyanodan ya da MIDI klavyeden nota çalar; son çalınan nota hedef olur.

Bilinmesi gerekenler:

- **Görüntülü görüşme ile bu araç ayrı cihazlarda olmalı** (özellikle telefonda). Telefonlar mikrofonu genellikle aynı anda tek uygulamaya verir.
- **Kablolu kulaklık** en iyi sonucu verir. Bluetooth kulaklık duyulan notayı belirgin biçimde geciktirir. Kulaklık yoksa “Hoparlör” seçili kalmalı: ölçüm, nota susunca başlar.
- **MIDI** için öğretmen bilgisayarda Chrome, Edge ya da Firefox kullanmalı; Safari MIDI desteklemez.
- Notayı başka oktavdan söylemek yanlış sayılmaz, ekranda ayrıca belirtilir.

## Nasıl çalışır

- Notanın sesi ağdan **gönderilmez**; yalnızca “La4 çalındı” bilgisi gider, ses öğrencinin cihazında üretilir.
- Öğrencinin sesi cihazından çıkmaz; perde cihazda ölçülür (YIN, AudioWorklet), yalnızca sayısal sonuç iletilir.
- Cihazlar WebRTC veri kanalıyla doğrudan konuşur. Birbirlerini bulmak için, ayrıca doğrudan yol engelliyse yedek olarak, herkese açık MQTT aracıları (EMQX, HiveMQ, Mosquitto) kullanılır; içerik oda kodundan türetilen anahtarla şifrelenir.
- Bu aracılar ücretsizdir ve kesintisizlik garantisi vermez. Adresleri `js/link.js` içindeki `BROKERS` listesindedir.

## Geliştirme

```bash
npm run dev
```

`http://localhost:5173` adresini aç. Testler: `npm test`
