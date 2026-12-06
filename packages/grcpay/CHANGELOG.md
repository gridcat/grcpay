# [grcpay-v1.2.0](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.5...grcpay-v1.2.0) (2026-12-06)


### Bug Fixes

* **grcpay:** discard webhook response bodies unread ([d47b539](https://github.com/gridcat/grcpay/commit/d47b539634513f9d557db2757209e3d2bc0e0a2c))
* **grcpay:** keep the broadcast marker when a send may have gone out ([47250fd](https://github.com/gridcat/grcpay/commit/47250fdc1260d1d63b2d6f53134c0f0747c628df))
* **grcpay:** re-check the deposit before paying out a funded wallet ([6d3129d](https://github.com/gridcat/grcpay/commit/6d3129d331e71ad745a5da15545fb33b20441c84))
* **grcpay:** retry incomplete expired refunds and record the receipts they cover ([df65a82](https://github.com/gridcat/grcpay/commit/df65a820eec6160caaf479b2342f842f44ab079d))


### Features

* **grcpay:** add held wallets released or refunded by the integrator ([d0accf0](https://github.com/gridcat/grcpay/commit/d0accf0e0f7ab7451e2d25b7a281d69fe973716d))
* **grcpay:** show held wallets and wallets stuck mid-send ([237db2e](https://github.com/gridcat/grcpay/commit/237db2ebe0b0ea122e0f8acd347bbabbd31c66fc))

# [grcpay-v1.1.5](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.4...grcpay-v1.1.5) (2026-11-11)


### Bug Fixes

* clear the production audit for grcpay and grcpay-frontend (proxy-addr, sharp, source-map-js) ([1dfed3c](https://github.com/gridcat/grcpay/commit/1dfed3cbfb9fc28ecdf91cca19c10daea52b0109))
* record the fee the daemon actually charges on every payout ([86e11bd](https://github.com/gridcat/grcpay/commit/86e11bddbb1fbd6eca96945efe8df9d979088905))

# [grcpay-v1.1.4](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.3...grcpay-v1.1.4) (2026-11-03)


### Bug Fixes

* bump next to 16.4.4 and patch body-parser, follow-redirects, joi, qs ([c721a23](https://github.com/gridcat/grcpay/commit/c721a236827f5a6b2e7ef9baa828c1d06a877027))

# [grcpay-v1.1.3](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.2...grcpay-v1.1.3) (2026-10-13)


### Bug Fixes

* dependencies ([9af6f5f](https://github.com/gridcat/grcpay/commit/9af6f5f0ab98695bebd784c1528cde0d7faf34bc))
* fix dependencies ([5b9ad2e](https://github.com/gridcat/grcpay/commit/5b9ad2e05b0113e0f0b5c2dbc60b4d7e648a73db))
* start http before the connection to the wallet to not to stuck ([5d459a2](https://github.com/gridcat/grcpay/commit/5d459a2fa75827bbb378f65deac054fc71440910))

# [grcpay-v1.1.2](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.1...grcpay-v1.1.2) (2026-09-29)


### Bug Fixes

* clear the production audit for grcpay (yayson 4, joi, morgan, qs) ([fd6e307](https://github.com/gridcat/grcpay/commit/fd6e3076a66031052fd64e5a814b07289d56f4ab))
* confine refunds to confirmed txs and harden secrets/limits ([f6fe31c](https://github.com/gridcat/grcpay/commit/f6fe31c0fde8412a360977253725301814bf2de5))
* dependencies tree ([f9c19ba](https://github.com/gridcat/grcpay/commit/f9c19baea4950ecaa0aa5685447f2b9fb837686a))
* fetch GRC quotes from CoinGecko's coin endpoint, optionally with a Demo key ([3f6f57f](https://github.com/gridcat/grcpay/commit/3f6f57f8edc321f1308293ecd7ae6ccf4994ecb5))
* remove residue ([474e969](https://github.com/gridcat/grcpay/commit/474e969e9371ba33738826e08b03188d49254c14))
* serve cached rates through CoinGecko outages and report feed health on /status ([5720bce](https://github.com/gridcat/grcpay/commit/5720bceff5bcc786c936c14e24f6577eaea40ea1))
* wait for the money to became mature before spending ([5560085](https://github.com/gridcat/grcpay/commit/5560085bd77f1262e5c7473f44216a0855127597))
* wallet status ([54a59fb](https://github.com/gridcat/grcpay/commit/54a59fbd8def234f1da7f52a071e2d0f43e1baf0))

# [grcpay-v1.1.1](https://github.com/gridcat/grcpay/compare/grcpay-v1.1.0...grcpay-v1.1.1) (2026-05-29)


### Bug Fixes

* adddress integrations test issue ([9166606](https://github.com/gridcat/grcpay/commit/91666060075c9deea8f6eaf6cb485b79bf41a1f9))
* prevent already spent issue ([7f08316](https://github.com/gridcat/grcpay/commit/7f0831605e47fe19b241f866b0f26b236caaef5a))

# [grcpay-v1.1.0](https://github.com/gridcat/grcpay/compare/grcpay-v1.0.0...grcpay-v1.1.0) (2026-05-26)


### Bug Fixes

* a lot of bugfixes ([b26d7de](https://github.com/gridcat/grcpay/commit/b26d7de335522d5161702eb96247c81753c33197))
* fix duplicated import ([3dd7b3f](https://github.com/gridcat/grcpay/commit/3dd7b3f68eb1224cc0752712ee7d45dd8e007b6d))
* fix ts issue ([fe5365e](https://github.com/gridcat/grcpay/commit/fe5365e3fac62fbffc650470daf361d908053216))


### Features

* outbound webhooks, crash-safe broadcasts, cancel-with-funds ([7e8d759](https://github.com/gridcat/grcpay/commit/7e8d75966530817f726779aa2be072dd105b761a))

# grcpay-v1.0.0 (2026-05-10)


### Features

* initial commit ([47ca411](https://github.com/gridcat/grcpay/commit/47ca41125bf8f64b17fee6398166a397927802c5))
* recreate infrastructure ([09ea4ba](https://github.com/gridcat/grcpay/commit/09ea4ba8a8695c91ff6ba88542556ded7959fbf5))
