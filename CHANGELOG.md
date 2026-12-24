# Changelog — Nomina API

Todas as mudanças notáveis da API são documentadas aqui.
Segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.0.0/) e [Semantic Versioning](https://semver.org/lang/pt-BR/).

## [2.12.0](https://github.com/Luzin7/nomina-be/compare/v2.11.0...v2.12.0) (2026-12-24)

### Features

* add shopping mode backend with atomic checkouts and idempotency ([39987c3](https://github.com/Luzin7/nomina-be/commit/39987c3175533f2e67e8f62f86025aff37095fde))

### Bug Fixes

* batch shopping product writes and validate checkout months and budget status ([c3d11f6](https://github.com/Luzin7/nomina-be/commit/c3d11f6c5655915ccaf2fe44b758932cdeca57e1))
* lock accounts before transactions and restart on account changes ([88e4579](https://github.com/Luzin7/nomina-be/commit/88e4579d2fe049f3a9cdcb64d4f982e02a401461))
* lock expenses before accounts when attaching shopping checkouts ([f894480](https://github.com/Luzin7/nomina-be/commit/f8944801d749887ec1ef8295130bd4107e206032))
* refresh account locks on retry and harden shopping queries and request handling ([6bc9284](https://github.com/Luzin7/nomina-be/commit/6bc9284d14e239858971b6de8c77a93b488dc391))
* scope checkout body limits and lock accounts before attaching expenses ([05f0f33](https://github.com/Luzin7/nomina-be/commit/05f0f331ae37d98d4ef5cf2864c120bb32a4122a))

## [2.11.0](https://github.com/Luzin7/nomina-be/compare/v2.10.0...v2.11.0) (2026-12-18)

### Features

* support historical OFX batches and deduplicate bank transactions ([262a90a](https://github.com/Luzin7/nomina-be/commit/262a90a578c09cb388be3331e10725113c62001c))

## [2.10.0](https://github.com/Luzin7/nomina-be/compare/v2.9.0...v2.10.0) (2026-12-16)

### Features

* add quick batch capture and web push notifications ([af4e003](https://github.com/Luzin7/nomina-be/commit/af4e003cfea13fc0c31315cd98619c457ccfb16d))

### Bug Fixes

* sync lockfile and reduce cognitive complexity ([aa9ab2d](https://github.com/Luzin7/nomina-be/commit/aa9ab2d5f9dc22e4ac5c7bc015b8654280fb9dab))

### Performance Improvements

* harden batch writes, jobs, cache and limits ([beee711](https://github.com/Luzin7/nomina-be/commit/beee7114926a4220b9581ab846a96cda2a6e4b61))

## [2.9.0](https://github.com/Luzin7/nomina-be/compare/v2.8.1...v2.9.0) (2026-12-01)

### Features

* expose balance adjustments in history ([d646ac9](https://github.com/Luzin7/nomina-be/commit/d646ac92a404cbc863eb813d28876441ba83f9fe))
* **report:** add normal-pace band, transaction author and workspace members ([1ebf9ff](https://github.com/Luzin7/nomina-be/commit/1ebf9ff98fa0879f3be4f8545a9e1fcf0dc891f3))

### Bug Fixes

* account for card invoices in cash projections ([de04929](https://github.com/Luzin7/nomina-be/commit/de0492956e3b4852813029d5cd58c6840d96c801))
* include manual adjustments in balance history ([0da3903](https://github.com/Luzin7/nomina-be/commit/0da39038716c5e54c047f3631d602aa797dd4fa7))
* include overdue cash expenses in projections ([ff9aaaf](https://github.com/Luzin7/nomina-be/commit/ff9aaaf7551d9151fcc808f6607bd0212aa19660))
* **invoices:** persist payment idempotency keys ([db0d8cb](https://github.com/Luzin7/nomina-be/commit/db0d8cbef4720b9cfc22d4e295159aa9eb528214))
* **invoices:** prevent concurrent overpayment of selected period ([3bd448d](https://github.com/Luzin7/nomina-be/commit/3bd448d76cf1d756bf80df8717a8e3bd85862c3a))
* **invoices:** require the target invoice period ([4ecf143](https://github.com/Luzin7/nomina-be/commit/4ecf143cd8ee2271f31d2076cdaaa8ce7a362341))
* propagate missing data across projected balances ([67816cd](https://github.com/Luzin7/nomina-be/commit/67816cdcbcf933d526486280305df0ba4190a10d))
* **recurring:** create first occurrence atomically ([9e62303](https://github.com/Luzin7/nomina-be/commit/9e6230325c788c7d95527c31ff549dcc7e03db9b))
* **recurring:** respect workspace day across account timezones ([5fdd001](https://github.com/Luzin7/nomina-be/commit/5fdd00127721389fa20f24b41d6c0d00bd65338a))
* **recurring:** use workspace day for first occurrence ([8da77e5](https://github.com/Luzin7/nomina-be/commit/8da77e54e43153439ab45fbd1eb88c8e59d00b7f))
* regenerate lockfile with CI npm version ([e582c5c](https://github.com/Luzin7/nomina-be/commit/e582c5c6ba61ed6d1668075bdc6c4aa3245e53ad))
* report projection shortage from closing balance ([6f8989d](https://github.com/Luzin7/nomina-be/commit/6f8989d2988a1a7ae6954f30e7ab292813022818))
* reserve card invoices due within spending cycle ([ac31813](https://github.com/Luzin7/nomina-be/commit/ac31813871beef682ddfe2e46394aa4226fc1630))
* reserve overdue pending cash expenses ([449c943](https://github.com/Luzin7/nomina-be/commit/449c943b3cd9c8df852a32b6cf13aabc83bef45d))
* scope release permissions to release job ([86e6cdf](https://github.com/Luzin7/nomina-be/commit/86e6cdf89a7a9325eca7b4ad1087b9cea6bd21ee))
* **timezone:** use workspace calendar for financial operations ([23b6dd3](https://github.com/Luzin7/nomina-be/commit/23b6dd3c2478f71b3deda7b3317b0932cfd683f4))
* **transaction:** preserve system audit actors without assigning them user authorship ([3f64ea6](https://github.com/Luzin7/nomina-be/commit/3f64ea65fee53dba14a5d095a438545e39be329a))
* update vulnerable backend dependencies ([5bfb585](https://github.com/Luzin7/nomina-be/commit/5bfb5850e9c692579e6d23691e4c2074c2f80cad))

## [2.8.1](https://github.com/Luzin7/nomina-be/compare/v2.8.0...v2.8.1) (2026-11-27)

### Bug Fixes

* **account:** retire the poisoned last-movements cache namespace ([0d895d8](https://github.com/Luzin7/nomina-be/commit/0d895d8545b01068de7d95a70242c22b2a685b0e))
* **account:** return last movement dates from raw rows ([794b9cd](https://github.com/Luzin7/nomina-be/commit/794b9cd50b5c15ee4cc5b94321352bf266366d52))

## [2.8.0](https://github.com/Luzin7/nomina-be/compare/v2.7.1...v2.8.0) (2026-11-27)

### Features

* **account:** expose per-account last movements in one read ([02e6470](https://github.com/Luzin7/nomina-be/commit/02e6470b9545508277b98bcfd89a8a1f9ea105d6))
* **budget:** return a sourced income prefill from the setup read ([7a9278e](https://github.com/Luzin7/nomina-be/commit/7a9278ed78093f376ecab54a7528245a123dc1ae))

### Bug Fixes

* **account:** require integer amounts on account writes ([1691558](https://github.com/Luzin7/nomina-be/commit/16915585a6825e66e9bbd7ccb0712726693865ea))
* **account:** return the signed credit card available limit ([7094603](https://github.com/Luzin7/nomina-be/commit/7094603255bad8fdf82e2802c6af400c0f74990c))
* **budget:** exclude unmapped root categories from the suggestion ([abf8708](https://github.com/Luzin7/nomina-be/commit/abf8708a04982ef7049b7133446b9fd9304f1105))
* **cache:** expose a single redis client ([fe0709c](https://github.com/Luzin7/nomina-be/commit/fe0709cb86384776e8bf2885e02efe7e5c17e29e))
* **cache:** log generation counter misses and failures ([60c8b71](https://github.com/Luzin7/nomina-be/commit/60c8b713bc0080592d8cd2a7be640fab38d113c3))
* **cache:** surface bump and read failures, cover month boundaries ([7cd35e9](https://github.com/Luzin7/nomina-be/commit/7cd35e939af5e223da0693e5dee32b886870ab1d))
* **cache:** throw on unavailable reads and throttle bump reports ([42ae544](https://github.com/Luzin7/nomina-be/commit/42ae544001c2bf6f19cdae4cfcd47f35aa8ab81a))
* **category:** scope usage counts to the requesting workspace ([d253fe4](https://github.com/Luzin7/nomina-be/commit/d253fe4841800dad0cbc028850956c9d107aff57))
* **dashboard:** expose one days remaining on available to spend ([a7461bf](https://github.com/Luzin7/nomina-be/commit/a7461bf2089746a295b90bf5b241b86566038692))
* **drizzle:** stop restoring statement_timeout outside an enclosing transaction ([c4183a3](https://github.com/Luzin7/nomina-be/commit/c4183a37694e8e892bde8307797af2ed2b23774e))
* **jobs:** invalidate report reads per workspace without awaiting in a loop ([5375e38](https://github.com/Luzin7/nomina-be/commit/5375e38df8d921114dddf7eb675d7c6d785dfcc5))
* **report-cache:** invalidate category expenses on structural writes ([7982e47](https://github.com/Luzin7/nomina-be/commit/7982e47d7fa7b2dc8c127ae043dcecff2f7bff5c))
* **report:** keep saving comparison sign on negative baseline ([3aaa110](https://github.com/Luzin7/nomina-be/commit/3aaa110283affc4da85bdabff2c79731716ff59f))

### Performance Improvements

* **report-cache:** scope expenses-by-category invalidation to the written month ([c8d0e66](https://github.com/Luzin7/nomina-be/commit/c8d0e66ceb43345a2dea75d0107eee7d3d415cfc))
* **spendable:** batch card-cycle reads and reuse the dashboard cycle ([606b387](https://github.com/Luzin7/nomina-be/commit/606b3873e600e368123a4298cc96bf409f31422a))

## [2.7.1](https://github.com/Luzin7/nomina-be/compare/v2.7.0...v2.7.1) (2026-11-25)

### Bug Fixes

* **account:** return the previous card invoice when the current one is not due ([2d2de20](https://github.com/Luzin7/nomina-be/commit/2d2de202fd09c81f32e240b5b81278e90e34c2a9))
* **spendable:** keep the cycle window and the current budget basis for card bills ([4389ed8](https://github.com/Luzin7/nomina-be/commit/4389ed8ff10dd1684f7e9d8a2fa9e10854a02ba8))
* **spendable:** read card headroom due date from the bill inside the cycle ([1caaae2](https://github.com/Luzin7/nomina-be/commit/1caaae2d993edf42bc5a5cdf7ce2fd48d3565110))
* **spendable:** serve the corrected payloads under a new cache version ([beb126d](https://github.com/Luzin7/nomina-be/commit/beb126d812029731fd9104c9639a4ce0c990ce95))

## [2.7.0](https://github.com/Luzin7/nomina-be/compare/v2.6.0...v2.7.0) (2026-11-25)

### Features

* **budget:** reset a month from the suggested plan ([a1cd6ca](https://github.com/Luzin7/nomina-be/commit/a1cd6ca2b28ed4e66df4160889f281426ed42532))
* **spendable:** compute what can be spent this cycle ([3ad7733](https://github.com/Luzin7/nomina-be/commit/3ad7733deedee41711f69ca072af6829f68a18de))
* **spendable:** expose GET /spendable and reuse it in the dashboard ([4a3c356](https://github.com/Luzin7/nomina-be/commit/4a3c356f185b8f096264e187581c58aaae035a69))
* **transaction:** delete future pending occurrences of a recurring rule ([51d2b9c](https://github.com/Luzin7/nomina-be/commit/51d2b9c03a4808dbaf95b1c4333c5f6b601d0381))
* **transaction:** detach recurring transactions that lose their rule ([77dcd0c](https://github.com/Luzin7/nomina-be/commit/77dcd0cbc895d8ceb4f0c9f482018c313ac04d2a))
* **transaction:** detect recurring suggestions after writes ([cec84b2](https://github.com/Luzin7/nomina-be/commit/cec84b251826f7f8b34a304ef96eb1ec1db71350))
* **transaction:** log the deactivation of an exhausted recurring plan ([b668b75](https://github.com/Luzin7/nomina-be/commit/b668b758b313bc2049b17278bf1b1e5b6260b4ec))
* **workspace:** add the cycle to workspaces ([c345689](https://github.com/Luzin7/nomina-be/commit/c345689079780407099a942c24bafcc38f891a97))

### Bug Fixes

* **account:** repair find-account validation ([df6e0c1](https://github.com/Luzin7/nomina-be/commit/df6e0c171aef2fc74995599f7794a780983a347b))
* **installment-schedule:** return the first occurrence strictly after the anchor ([8727ad3](https://github.com/Luzin7/nomina-be/commit/8727ad34052324a4a70f58bf4cf13378f5624bb7))
* **recurring:** resolve zoned date math through the wall clock ([92a3cf4](https://github.com/Luzin7/nomina-be/commit/92a3cf42c31f6ceb81781bc6fa7aff9890b97ff0))
* **recurring:** schedule rules in their account timezone ([77a1f5b](https://github.com/Luzin7/nomina-be/commit/77a1f5bf4417571cc350c5333365e15823168d97))
* **spendable:** anchor the occurrence walk and match materialized days ([ece72d0](https://github.com/Luzin7/nomina-be/commit/ece72d009183ff9d43b7250925db84e25b14ab1a))
* **spendable:** exclude debited pending bills and unreadable cards ([6456cf9](https://github.com/Luzin7/nomina-be/commit/6456cf902aa43207fadb38e01719dfd915d026f1))
* **spendable:** read cash and pending obligations in one statement ([dae1b89](https://github.com/Luzin7/nomina-be/commit/dae1b89d731f02cd540a33c206b9aa46b0d36757))
* **spendable:** schedule rules in their account timezone ([28852b5](https://github.com/Luzin7/nomina-be/commit/28852b56234c601b76c73a52724b5b4a5e3cb615))
* **transaction:** stop recurring generation at the plan end ([acab4de](https://github.com/Luzin7/nomina-be/commit/acab4de1f353da07ed8a1639c22d2a3a5e3841c9))
* **workspace:** require owner or admin membership to update workspace ([6b1c006](https://github.com/Luzin7/nomina-be/commit/6b1c0068af0c678e510a453c824e67c097ebadd6))

### Performance Improvements

* **spendable:** group the debited movements once in the cash snapshot ([eebc6ef](https://github.com/Luzin7/nomina-be/commit/eebc6efeacc85e77ac43be39f71c9f4d4e9e6b59))
* **spendable:** probe the debited movements per pending bill ([a826272](https://github.com/Luzin7/nomina-be/commit/a826272af21e87f9688f89c20e11f12c14d62daa))
* **spendable:** use sargable cycle ranges and batch card invoice totals ([89591c0](https://github.com/Luzin7/nomina-be/commit/89591c027219beb8e09fee6805f3adfeac202d4d))

## [2.6.0](https://github.com/Luzin7/nomina-be/compare/v2.5.2...v2.6.0) (2026-11-16)

### Features

* **budget:** list unbudgeted roots in the status ([54f909c](https://github.com/Luzin7/nomina-be/commit/54f909c13c83a20486960c5f154be00ca6b1368c))

## [2.5.2](https://github.com/Luzin7/nomina-be/compare/v2.5.1...v2.5.2) (2026-11-16)

### Bug Fixes

* **budget:** classify breaches by the controlled set ([ca85323](https://github.com/Luzin7/nomina-be/commit/ca85323c847315ccc1ea2330e602177c53be97a5))
* **budget:** report over plan only from controlled allocated roots ([c5b15aa](https://github.com/Luzin7/nomina-be/commit/c5b15aa83ff7038bbab3ef7d1cc8d61cdd92c576))
* **budget:** treat savings as a floor and exclude unbudgeted categories from over plan ([46a54df](https://github.com/Luzin7/nomina-be/commit/46a54df7706959f5b40710ebd187014fab9c4dcb))

### Performance Improvements

* **report:** read the budget snapshot once ([5b07c26](https://github.com/Luzin7/nomina-be/commit/5b07c265d2793e12c1828fca49dd395036a4ec95))

## [2.5.1](https://github.com/Luzin7/nomina-be/compare/v2.5.0...v2.5.1) (2026-11-16)

### Bug Fixes

* **transaction:** block accepting a recurring suggestion whose bill already has an active rule ([bc6b5d1](https://github.com/Luzin7/nomina-be/commit/bc6b5d1164304cdeb82e7661f23acbb42c0b1344))
* **transaction:** serialise accepts per bill and keep the replay contract ([2a5b988](https://github.com/Luzin7/nomina-be/commit/2a5b988e411c7d16eb546848ddecaff2955d9efa))

## [2.5.0](https://github.com/Luzin7/nomina-be/compare/v2.4.0...v2.5.0) (2026-11-16)

### Features

* **budget:** map the new taxonomy roots to budget groups ([f56638c](https://github.com/Luzin7/nomina-be/commit/f56638cb780e5de619634cd39453fac49435b2be))
* **categories:** expand default workspace category taxonomy ([495744c](https://github.com/Luzin7/nomina-be/commit/495744c78a94f1934761b66a45273045140d4a06))

### Bug Fixes

* **budget:** exclude recurring reimbursements from real income ([0ec6800](https://github.com/Luzin7/nomina-be/commit/0ec6800702fa47ba1e2b88033d7e2b1b9ebe2a6f))

## [2.4.0](https://github.com/Luzin7/nomina-be/compare/v2.3.1...v2.4.0) (2026-11-15)

### Features

* **accounts:** add balance adjustment endpoint ([e5c8c12](https://github.com/Luzin7/nomina-be/commit/e5c8c12a50840ad881070a48194dc929f2e41cce))
* **accounts:** add balance_adjustments table ([f49fb1a](https://github.com/Luzin7/nomina-be/commit/f49fb1a267b2483a752b1d5e9d21cd8f87c077c2))
* **account:** upcoming card invoices endpoint ([b6d41f2](https://github.com/Luzin7/nomina-be/commit/b6d41f2a6d957f0417b5b0101abde922cd798f80))
* **budget:** accept split with edited allocations ([27e935c](https://github.com/Luzin7/nomina-be/commit/27e935c06b0438f0e46cd095e4ef8a6e1682084a))
* **budget:** cache suggestion with single-flight ([aecb70e](https://github.com/Luzin7/nomina-be/commit/aecb70e9fbabd515f5577fc456457ba715679c5c))
* **budget:** compute suggested plan in a module ([c1af5f0](https://github.com/Luzin7/nomina-be/commit/c1af5f07630a7743b13c3a3ef6dda527e72b7fcc))
* **budget:** serve the suggested plan on the hero and month pace ([b850ad4](https://github.com/Luzin7/nomina-be/commit/b850ad4d88413ce468d14c13728cbf97e85366d6))
* **budget:** use median income and yield filter ([10d15db](https://github.com/Luzin7/nomina-be/commit/10d15db90d1a072bec8445a7e0b3b67f3bd92c36))
* **cache:** log read-through cache misses ([0db2ec8](https://github.com/Luzin7/nomina-be/commit/0db2ec81732dc5c1ba5effc29381ffa7a1d06a65))
* **goal:** derive goal progress from the linked account ([db4aa67](https://github.com/Luzin7/nomina-be/commit/db4aa670b49b2bca7f0597ac41ab1207f18a230f))
* **goals:** add progress source to goals ([0a1c03f](https://github.com/Luzin7/nomina-be/commit/0a1c03f8423a7e2d32776a69a08da0875f1e3de4))
* **report:** add plan eligibility from completed months ([82376cc](https://github.com/Luzin7/nomina-be/commit/82376ccab21abc6c9da1a33b2fd851ff5013aa48))

### Bug Fixes

* **budget:** anchor glide step on first income ([2215873](https://github.com/Luzin7/nomina-be/commit/2215873641be95d7cdeae56b4376ea1e803ac254))
* **budget:** skip only the month of a split rejection ([b553541](https://github.com/Luzin7/nomina-be/commit/b55354157c49a915bd67af9a2a79e3eccffbefec))
* **budget:** skip only the month on later reject ([7345e10](https://github.com/Luzin7/nomina-be/commit/7345e1041a9e9e69295640ba2e252ec552dc1a4b))
* **db:** reconcile legacy credit card balance drift with a RECONCILIATION movement ([d97bc14](https://github.com/Luzin7/nomina-be/commit/d97bc14c352e5da75aa39dd906a58cf397a95e78))
* **db:** scope 0044 post-deploy check to the reconciled card and rename its integration spec ([31cf1fc](https://github.com/Luzin7/nomina-be/commit/31cf1fc20c3412f02e54bd84eafb485bcfb585e7))
* **goal:** return the linked account balance from goal create ([15599f7](https://github.com/Luzin7/nomina-be/commit/15599f7634c70e29af81dcde657f3253c0720300))
* **recurring:** anchor monthly and yearly dates ([9382b3a](https://github.com/Luzin7/nomina-be/commit/9382b3a8f103140a953930f94bd91a7e1662f427))
* **report:** report suggestion failures and cache the fallback briefly ([a45b5aa](https://github.com/Luzin7/nomina-be/commit/a45b5aaf2b4f5c35974f4985b07dfd5c1bbc5739))

### Performance Improvements

* **account:** batch card invoice totals in SQL ([002c2d5](https://github.com/Luzin7/nomina-be/commit/002c2d5469053a2e8d0486d3886013bd741be719))
* **report:** use cached Intl for zoned dates ([d4e8599](https://github.com/Luzin7/nomina-be/commit/d4e8599443dc30df24d23c943a8aaf326917d569))

## [2.3.1](https://github.com/Luzin7/nomina-be/compare/v2.3.0...v2.3.1) (2026-11-15)

### Bug Fixes

* **dashboard:** keep available-to-spend insight on slow sources ([#143](https://github.com/Luzin7/nomina-be/issues/143)) ([9e2df7e](https://github.com/Luzin7/nomina-be/commit/9e2df7ef3a787386110f9c6e4168867ea2b26175))
* **db:** move legacy UTC midnight transaction dates to workspace local midnight ([#142](https://github.com/Luzin7/nomina-be/issues/142)) ([540ff47](https://github.com/Luzin7/nomina-be/commit/540ff47bc1f139a9b1424e8bef5bc03a031b60e2))
* **report:** accept years 2000-2100 in budget status and report queries ([#141](https://github.com/Luzin7/nomina-be/issues/141)) ([948c04d](https://github.com/Luzin7/nomina-be/commit/948c04dedd392d40fc60c10762efec9112bdbd3c))

## [2.3.0](https://github.com/Luzin7/nomina-be/compare/v2.2.4...v2.3.0) (2026-11-15)

### Features

* **account:** add balanceUpdatedAt and fix app boot ([#125](https://github.com/Luzin7/nomina-be/issues/125)) ([11a7ee6](https://github.com/Luzin7/nomina-be/commit/11a7ee6dfda10ceab2bf5055d04b1a32cdab2ab3))
* **account:** card invoice autopay ([#127](https://github.com/Luzin7/nomina-be/issues/127)) ([2ec57b4](https://github.com/Luzin7/nomina-be/commit/2ec57b4217e3861a9946a6dd6b2ec6de8bb2b010))
* **budget:** add budget engine and status API ([#110](https://github.com/Luzin7/nomina-be/issues/110)) ([347ad75](https://github.com/Luzin7/nomina-be/commit/347ad753d280c40421658fa9c8600c559ea784f8))
* **budget:** add fixed-target budget mode ([#117](https://github.com/Luzin7/nomina-be/issues/117)) ([64caad8](https://github.com/Luzin7/nomina-be/commit/64caad8e25f5f3f1b8fa93f9414ce21cd1e18dc6))
* **budget:** add Investimentos category and rebalance the preset ([#111](https://github.com/Luzin7/nomina-be/issues/111)) ([2ca981f](https://github.com/Luzin7/nomina-be/commit/2ca981fd71e7c7d4e289c0cf18909cb3e6b5b8ad))
* **budget:** add month-3 budget suggestion schema ([#133](https://github.com/Luzin7/nomina-be/issues/133)) ([7a29cf0](https://github.com/Luzin7/nomina-be/commit/7a29cf0ecf2a5907cb4a513e3085838c0cf6b09f))
* **budget:** add month-3 suggestion engine ([#134](https://github.com/Luzin7/nomina-be/issues/134)) ([c08abf3](https://github.com/Luzin7/nomina-be/commit/c08abf37364fab2bd04b8fa545596d2537d44e0b))
* **cache:** server cache revalidation per domain ([#128](https://github.com/Luzin7/nomina-be/issues/128)) ([5c6ce0b](https://github.com/Luzin7/nomina-be/commit/5c6ce0b7ac45c6c05f63a46790904364fd7f1681))
* **card-cycle:** add per-card cycle budget ([#118](https://github.com/Luzin7/nomina-be/issues/118)) ([2962601](https://github.com/Luzin7/nomina-be/commit/29626015d5f896f50f1a424839955f0e721827da))
* **category:** add workspace category CRUD and hidden categories ([#116](https://github.com/Luzin7/nomina-be/issues/116)) ([732f531](https://github.com/Luzin7/nomina-be/commit/732f531bac188b781bb8d936a302fa339e99dada))
* **dashboard:** add available-to-spend endpoint ([#126](https://github.com/Luzin7/nomina-be/issues/126)) ([3512caf](https://github.com/Luzin7/nomina-be/commit/3512caf03e79ccf6886bdbdc7a0d2bb9400191db))
* **goal:** add goals table, repository and endpoints ([#120](https://github.com/Luzin7/nomina-be/issues/120)) ([917ca24](https://github.com/Luzin7/nomina-be/commit/917ca24db87e118f2e915118b88de07c0fa02003))
* **goal:** goal contributions with history (BE-2) ([#131](https://github.com/Luzin7/nomina-be/issues/131)) ([4200411](https://github.com/Luzin7/nomina-be/commit/42004116453c249f1b8e3ff84b1469fe2f132bf4))
* **recurring:** add bill suggestions from history ([#114](https://github.com/Luzin7/nomina-be/issues/114)) ([b1f6c83](https://github.com/Luzin7/nomina-be/commit/b1f6c8355525e6edbac9981df31862cf6fcec273))
* **report:** add cash-flow projection horizon ([#119](https://github.com/Luzin7/nomina-be/issues/119)) ([0ff56da](https://github.com/Luzin7/nomina-be/commit/0ff56da5b615afd8081860c435d870c34e2af539))
* **report:** add month pace and list totals ([#130](https://github.com/Luzin7/nomina-be/issues/130)) ([eda2fdc](https://github.com/Luzin7/nomina-be/commit/eda2fdc43e5b81a475d90b9ee69bc042f2012196))
* **report:** add provisional month plan ([#132](https://github.com/Luzin7/nomina-be/issues/132)) ([c4ab089](https://github.com/Luzin7/nomina-be/commit/c4ab0892bf049484787379c8e5efb3dce9a3c550))
* **report:** serve pace balance beside habits ([cdc4cd7](https://github.com/Luzin7/nomina-be/commit/cdc4cd7b2a65f77e7395ab2521112b302386f8ed))
* **subscription:** raise MVP plan limits and tag plan-limit 403s ([#109](https://github.com/Luzin7/nomina-be/issues/109)) ([2b1117a](https://github.com/Luzin7/nomina-be/commit/2b1117a0b80dafd6f6575c10d91501542e0c65aa))

### Bug Fixes

* **budget:** give Impostos its own preset group ([#112](https://github.com/Luzin7/nomina-be/issues/112)) ([907aa2e](https://github.com/Luzin7/nomina-be/commit/907aa2e1525455d52de1fcf2a0588665d3744f98))
* **budget:** roll child category spend up to its allocated parent ([#115](https://github.com/Luzin7/nomina-be/issues/115)) ([5b29650](https://github.com/Luzin7/nomina-be/commit/5b296501b0aa6393cfbe152680227732714d41f5))
* **budget:** suggest split limits in whole reais ([#135](https://github.com/Luzin7/nomina-be/issues/135)) ([6043c42](https://github.com/Luzin7/nomina-be/commit/6043c42b2dcef611cf2736ec6997cb632510ae13))
* **category:** close audit gaps from docs 07-08 ([#123](https://github.com/Luzin7/nomina-be/issues/123)) ([364beae](https://github.com/Luzin7/nomina-be/commit/364beaedd119057f60fd87bd597a94c34f27a1ab))
* **db:** align FK catalogue and actions with production ([#138](https://github.com/Luzin7/nomina-be/issues/138)) ([46418c5](https://github.com/Luzin7/nomina-be/commit/46418c55db2c25d939c0da4b3b419623a2d95b94))
* **db:** convert naive timestamp columns to timestamptz ([#140](https://github.com/Luzin7/nomina-be/issues/140)) ([63ef5be](https://github.com/Luzin7/nomina-be/commit/63ef5bed83e9a3d6e4d7d61646c7a09be870d55c))
* **projection:** close audit gaps from doc 09 ([#122](https://github.com/Luzin7/nomina-be/issues/122)) ([bc62002](https://github.com/Luzin7/nomina-be/commit/bc620026bab2a20a4b82942081462503aff201a3))
* **recurring:** sum expenses in committed summary ([#121](https://github.com/Luzin7/nomina-be/issues/121)) ([c18aae9](https://github.com/Luzin7/nomina-be/commit/c18aae9d5079aa475d848f3fa6940142689de629))
* **recurring:** unlink transactions when a recurring rule is deleted ([#136](https://github.com/Luzin7/nomina-be/issues/136)) ([d4080c4](https://github.com/Luzin7/nomina-be/commit/d4080c4448452e29fe20e5e830bd4f2941ce2ea2))
* **report:** read naive UTC timestamps in month projection ([#139](https://github.com/Luzin7/nomina-be/issues/139)) ([02ea92c](https://github.com/Luzin7/nomina-be/commit/02ea92c259bf46b1ae59ac641f0c1583d698ce99))
* **sonar:** close security and reliability issues ([#124](https://github.com/Luzin7/nomina-be/issues/124)) ([1af36d0](https://github.com/Luzin7/nomina-be/commit/1af36d082bd6e4ef61f6be27754df090c5b87d17))
* **transaction:** resolve list day range in the workspace timezone ([#129](https://github.com/Luzin7/nomina-be/issues/129)) ([e5e695a](https://github.com/Luzin7/nomina-be/commit/e5e695ab7b27c7499d7d302dcc1144637d769cf9))

### Performance Improvements

* **recurring:** batch suggestion writes in GET /suggestion ([#137](https://github.com/Luzin7/nomina-be/issues/137)) ([8690b26](https://github.com/Luzin7/nomina-be/commit/8690b26e61892dee3dfd551f2246a8fcd3689997))

## [2.2.4](https://github.com/Luzin7/nomina-be/compare/v2.2.3...v2.2.4) (2026-11-03)

### Bug Fixes

* **release:** republica a 2.2.3 que falhou ao publicar ([0262381](https://github.com/Luzin7/nomina-be/commit/0262381d00839eaeca8aacb52b23bd5de3de8233))

## [2.2.3](https://github.com/Luzin7/nomina-be/compare/v2.2.2...v2.2.3) (2026-11-03)

### Bug Fixes

* **observability:** tira IP do usuário do Sentry e ignora health check ([fbf2b32](https://github.com/Luzin7/nomina-be/commit/fbf2b32a3b848c0e62640af5a5f29867855a69b5))

## [2.2.2](https://github.com/Luzin7/nomina-be/compare/v2.2.1...v2.2.2) (2026-11-03)

### Performance Improvements

* **report:** resumo do mês usa a versão por workspace e TTL de 6 h ([e643b23](https://github.com/Luzin7/nomina-be/commit/e643b23c9ba1557afb36347d4b0f479d35d587d7)), closes [#101](https://github.com/Luzin7/nomina-be/issues/101)

## [2.2.1](https://github.com/Luzin7/nomina-be/compare/v2.2.0...v2.2.1) (2026-11-03)

### Bug Fixes

* **db:** alinha índices do schema com produção ([4c8d144](https://github.com/Luzin7/nomina-be/commit/4c8d144ea634d4725e1ffa96b22b4ca47e12937a))
* **deps:** regera package-lock com npm 10 (mesma versão do CI) ([dc1b9c1](https://github.com/Luzin7/nomina-be/commit/dc1b9c1bbc3512d1341f375b6824e0666ea30f3b))

### Performance Improvements

* **report:** cache de relatórios com versão por workspace e TTL de 6 h ([99ecbac](https://github.com/Luzin7/nomina-be/commit/99ecbac60d70ec34542a1a88b1911c39e71b40d2))

## [2.2.0](https://github.com/Luzin7/nomina-be/compare/v2.1.0...v2.2.0) (2026-10-24)

### Features

* **report:** projeção do fim do mês pela mesma janela do histórico e contas fixas ([bbe173d](https://github.com/Luzin7/nomina-be/commit/bbe173dfdce38c68092d4afb2f477c72311b2a07))

### Bug Fixes

* **workspace:** lista todos os workspaces em que o usuário é membro ([018a6aa](https://github.com/Luzin7/nomina-be/commit/018a6aa02b3346a85d3d9a2049b9ef425a6ec85e))

## [2.1.0](https://github.com/Luzin7/nomina-be/compare/v2.0.0...v2.1.0) (2026-10-24)

### Features

* **report:** adiciona netWorth ao balance-evolution ([b419147](https://github.com/Luzin7/nomina-be/commit/b419147a054dd82a1327a3e7fce24a2df5b6debe))
* **report:** adiciona projeção de fim do mês ([114cc0d](https://github.com/Luzin7/nomina-be/commit/114cc0d801b1c2b443f33c6a59ae9760c4a5be02))
* **transaction:** expõe descrição e parcelas ([aed63df](https://github.com/Luzin7/nomina-be/commit/aed63df621094ba0f434512ef7d032e2dc73545b))

### Bug Fixes

* **account:** persiste timezone da conta ([caf3f4b](https://github.com/Luzin7/nomina-be/commit/caf3f4b727cfc407f2cc6ab5cfa7e9bcd5c43df4))
* **transaction:** calcula parcela na listagem ([4fecaa3](https://github.com/Luzin7/nomina-be/commit/4fecaa307c5faf40ba806851bdbb9ce00acecab8))

## [2.0.0](https://github.com/Luzin7/nomina-be/compare/v1.5.1...v2.0.0) (2026-10-23)

### ⚠ BREAKING CHANGES

* **transaction:** nomina-fe sends startDate on this route (nomina-fe#71) and
must confirm the payload carries no extra keys, expect lastGenerated to be
null after a start-date edit, and handle 422 for a credit-card destination.
* **transaction:** nomina-fe must send the desired status and treat 409 as
"nothing changed"; adapting that client is a separate task in its repo.

### Features

* **account:** liquida parcela agendada sem reconferir limite ([a7c69bc](https://github.com/Luzin7/nomina-be/commit/a7c69bc23238db48afa244210041b338df7c62f0))
* **account:** record every balance change as a movement ([558b04e](https://github.com/Luzin7/nomina-be/commit/558b04eb47150d5f506e064ed44d051ea7d6fbd7)), closes [#30](https://github.com/Luzin7/nomina-be/issues/30)
* **auth:** sessões de autenticação e rotação de refresh token ([d204a86](https://github.com/Luzin7/nomina-be/commit/d204a863a2aa518d2055dba77d00bb5b78dea089))
* **category:** unifica categorias legadas repetidas ([cfbe3ae](https://github.com/Luzin7/nomina-be/commit/cfbe3ae3ca824a7e947f1562d4fa8d3c6dee5875))
* **db:** block drizzle-kit on non-local hosts ([b3a5a69](https://github.com/Luzin7/nomina-be/commit/b3a5a691b288ce53f3430f2f61aec3fbf937db8e))
* **reconciliation:** report balance drift from the ledger ([550347e](https://github.com/Luzin7/nomina-be/commit/550347e41f6660cce13287f5d07a51669ce7159c)), closes [#30](https://github.com/Luzin7/nomina-be/issues/30) [#41](https://github.com/Luzin7/nomina-be/issues/41)
* **recurring:** backfill de parcelas e pré-checks ([d3f46cb](https://github.com/Luzin7/nomina-be/commit/d3f46cb0085574aba99a85e920833fd609c45217))
* **recurring:** persiste número de parcelas ([1549956](https://github.com/Luzin7/nomina-be/commit/1549956c30291684807401422cf82b22a2108fbd))
* **report:** resumo do mês compara com o mesmo período do mês anterior ([e46007d](https://github.com/Luzin7/nomina-be/commit/e46007db3b288c5f476567bf130c6202e677fdd0))
* **transaction:** endpoint de compra parcelada ([08c9dc8](https://github.com/Luzin7/nomina-be/commit/08c9dc8ff9c414e5f41cc352f4d3bc39482a39ba))
* **transaction:** job diário conclui parcelas vencidas do cartão ([b2c87e5](https://github.com/Luzin7/nomina-be/commit/b2c87e565f92560350178f26e48b154574e163ce))
* **transaction:** lista retorna conta de origem e destino ([383519a](https://github.com/Luzin7/nomina-be/commit/383519af02147f22b472bff3d691739b7a2088ac))
* **transaction:** set the desired status instead of toggling ([b79a54a](https://github.com/Luzin7/nomina-be/commit/b79a54a5ce93d4839d4556febfe819d9b4e57d9d))

### Bug Fixes

* **account:** gera id antes do insert da conta ([e8a73be](https://github.com/Luzin7/nomina-be/commit/e8a73be3320a0cdba8126a8ac68bc614983975bb))
* **account:** preserve balance on account edit ([498798d](https://github.com/Luzin7/nomina-be/commit/498798db162babe9cf6370a4572a87e95767fed9)), closes [#40](https://github.com/Luzin7/nomina-be/issues/40)
* **account:** require the movement actor and alert on backfill failures ([3149358](https://github.com/Luzin7/nomina-be/commit/3149358f032673f0a772219b4a1090cc93992e77))
* **account:** write balance as a relative delta ([436d3ae](https://github.com/Luzin7/nomina-be/commit/436d3ae735377f87d001495830cb7cfdef778a6a))
* **auth:** mapeia erros de autorização para 401 e 403 ([6474804](https://github.com/Luzin7/nomina-be/commit/6474804aaae463e4b1ae0cd1515b11bee8b9a720))
* **auth:** reuso de refresh token dentro de 60s ([a423d38](https://github.com/Luzin7/nomina-be/commit/a423d38dc005c1e504b30191e0dee6620b4a3177))
* **cache:** fail closed when the Redis lock is unavailable and bound redis command timeouts ([fa74fd8](https://github.com/Luzin7/nomina-be/commit/fa74fd8678b8798cec7f2acb41b724fce4330bf3)), closes [#28](https://github.com/Luzin7/nomina-be/issues/28)
* **cache:** only release locks owned by the caller ([5588809](https://github.com/Luzin7/nomina-be/commit/558880946ac6b3b9f2aa570a460d48c516d7c958)), closes [#52](https://github.com/Luzin7/nomina-be/issues/52)
* **categories:** drop real production index names in 0018 migration ([dee5ed8](https://github.com/Luzin7/nomina-be/commit/dee5ed86910f1ef085c802b0bc026a249ea1ccbc))
* **categories:** remap all legacy global categories in 0018 migration ([e6764bf](https://github.com/Luzin7/nomina-be/commit/e6764bfc0ef916fac7a366c74c7b5f3316d58c26))
* **categories:** seed default categories as per-workspace UUIDs ([ccd79b8](https://github.com/Luzin7/nomina-be/commit/ccd79b80c4253be994e13b2977966d5d6ca7f48f))
* **database:** fixa TimeZone=UTC na sessão do drizzle ([fb65adc](https://github.com/Luzin7/nomina-be/commit/fb65adc877eb5534317f2255c591f7d687448047))
* **db:** allow null category on recurring rows ([2d20eaf](https://github.com/Luzin7/nomina-be/commit/2d20eaf0803aac39e7b9e945e10e1a9091786109))
* **db:** corrige baseline do drizzle e preserva 0016/0017 ([a8ff530](https://github.com/Luzin7/nomina-be/commit/a8ff53091957bc4dcc6112a686fb0d6fdcdfc909))
* **db:** renumber generated drizzle migrations ([eabcb15](https://github.com/Luzin7/nomina-be/commit/eabcb15d414bb93fc3afcfb5ee6468b98913116e)), closes [#53](https://github.com/Luzin7/nomina-be/issues/53)
* **db:** unique index on transactions (recurring_transaction_id, date) ([3b2f852](https://github.com/Luzin7/nomina-be/commit/3b2f852f668c414b00ed0962aadb112b7f10cf94))
* **http:** answer 503 on postgres lock and statement timeouts ([cac9f18](https://github.com/Luzin7/nomina-be/commit/cac9f18551cedaef41794476227651e6eba78cc8)), closes [#30](https://github.com/Luzin7/nomina-be/issues/30)
* **http:** limite de requisições por usuário em vez de IP compartilhado ([c88dec8](https://github.com/Luzin7/nomina-be/commit/c88dec8a8283ad93aa7496ff8a5facdbdf4433f6))
* **jobs:** disambiguate recurring job outcomes ([3cdf1ac](https://github.com/Luzin7/nomina-be/commit/3cdf1ac3948a744cf5d822db4d7832a208f6c9e5)), closes [#54](https://github.com/Luzin7/nomina-be/issues/54)
* **ledger:** abre saldo na conta Carteira padrão ([a7c2555](https://github.com/Luzin7/nomina-be/commit/a7c2555883747e324110ec9a42dbd171e889e8df))
* **ledger:** conciliação usa só movimentações ([b7869dc](https://github.com/Luzin7/nomina-be/commit/b7869dc54154ddfdd4d03ab5ba0e7326006e0b76))
* **migrations:** make 0016 and 0017 safe to re-run ([4eceb1f](https://github.com/Luzin7/nomina-be/commit/4eceb1f20a72e7f82d18682eeaaa781a45926be7))
* pula rate limit no job de liquidação de parcelas de cartão ([8576701](https://github.com/Luzin7/nomina-be/commit/8576701353fd345b215a23780cbb73f75abcc39d))
* **transaction:** apply account and start edits ([d3dca27](https://github.com/Luzin7/nomina-be/commit/d3dca27387c1d7e87210089daf9db35a612dc121)), closes [#43](https://github.com/Luzin7/nomina-be/issues/43) [#43](https://github.com/Luzin7/nomina-be/issues/43)
* **transaction:** enforce idempotency on transaction and invoice payment routes ([cb400b0](https://github.com/Luzin7/nomina-be/commit/cb400b0c1b2c5fcc194dfe02f17e56afc70ea3a2)), closes [#27](https://github.com/Luzin7/nomina-be/issues/27)
* **transaction:** filtro por conta inclui transferências recebidas ([3fcaa48](https://github.com/Luzin7/nomina-be/commit/3fcaa48d56482800faf71850228032ab7668456c))
* **transactions:** keyset na geração de recorrências e falha visível do job ([346ee3d](https://github.com/Luzin7/nomina-be/commit/346ee3d038a77c51015b7e6d919c859a269bb099))
* **transactions:** skip already-generated rows and report the real count ([c283046](https://github.com/Luzin7/nomina-be/commit/c2830466933c02df58bd70eeac585fddb634ce8f))
* **workspace:** aceite de convite normaliza código e mostra o motivo ([0ffe340](https://github.com/Luzin7/nomina-be/commit/0ffe340cd5520670a9457f782fedea062d6ae6f3))

## [1.5.1](https://github.com/Luzin7/nomina-be/compare/v1.5.0...v1.5.1) (2026-10-10)

### Bug Fixes

* **env:** lê REDIS_ENABLED como flag e fecha o job interno sem CRON_API_KEY ([8845abb](https://github.com/Luzin7/nomina-be/commit/8845abb67123c92ca4c6399bf3ba585357cae8c5))

## [1.5.0](https://github.com/Luzin7/nomina-be/compare/v1.4.0...v1.5.0) (2026-10-10)

### Features

* **invoice:** monta o extrato da fatura com saldo anterior ([bbf3fce](https://github.com/Luzin7/nomina-be/commit/bbf3fcea4da7378fbf602e8a96203c02ccf1d699))

### Bug Fixes

* **invoice:** calcula a fatura do cartão pelo extrato, não pelo carimbo do pagamento ([6943326](https://github.com/Luzin7/nomina-be/commit/69433268c2263cfc03b525a914f218eb77297499))

## [1.4.0](https://github.com/Luzin7/nomina-be/compare/v1.3.1...v1.4.0) (2026-10-02)

### Features

* **auth:** refresh token em cookie httpOnly com rotação atômica ([58ce58e](https://github.com/Luzin7/nomina-be/commit/58ce58ed665d06bf73e1899381c9a150e071c595))

### Bug Fixes

* **invoice:** corrige pagamento de fatura e transferência para cartão ([979d143](https://github.com/Luzin7/nomina-be/commit/979d143e17ccb104030ef1dea0f96389ed58f4cf))

## [1.3.1](https://github.com/Luzin7/nomina-be/compare/v1.3.0...v1.3.1) (2026-10-01)

### Bug Fixes

* **invoice:** corrige ciclo da fatura e separa cobranças de pagamentos ([a4e0093](https://github.com/Luzin7/nomina-be/commit/a4e0093e1d13ea6efc1193fc21147dd40bdf3ddd))
* **release:** corrige notas vazias, tag maiúscula no GHCR e integra release ao push em main ([3baef1f](https://github.com/Luzin7/nomina-be/commit/3baef1f63d32b30671852357f13c4ae1238eb02d))
* **release:** regenera package-lock com npm 10 para bater com o npm ci do CI ([f2a03fb](https://github.com/Luzin7/nomina-be/commit/f2a03fbaef01391c7c0916afa8a164c4d8df299d))
* **report:** ancora saldo de contas correntes na evolucao patrimonial ([38e43be](https://github.com/Luzin7/nomina-be/commit/38e43beb0fad413a9cf35495d4d5eed13d52b0d1))

## [1.3.0](https://github.com/Luzin7/nomina-be/compare/v1.2.1...v1.3.0) (2026-10-01)

## [1.2.1](https://github.com/Luzin7/nomina-be/compare/v1.2.0...v1.2.1) (2026-09-18)

## [1.2.0](https://github.com/Luzin7/nomina-be/compare/v1.1.0...v1.2.0) (2026-09-14)

## [1.1.0](https://github.com/Luzin7/nomina-be/compare/v1.0.1...v1.1.0) (2026-09-13)

## [1.0.1](https://github.com/Luzin7/nomina-be/compare/v1.0.0...v1.0.1) (2026-08-27)

## 1.0.0 (2026-08-06)

---

## [Unreleased]

### Alterado (breaking)

- `categoryId` passa a ser obrigatório em `Transaction` e `RecurringTransaction` — entidade, DTOs, schema Drizzle e migration `0013`. Transferências e pagamento de fatura são a exceção: o backend resolve sozinho uma categoria de sistema (ver Adicionado)
- `closingDay` (dia fixo do mês) substituído por `closingDaysBeforeDue` (dias antes do vencimento) em `CreditCard`, DTOs, `DateProvider.calculateInvoiceCycle`, schema e migration `0012`. O valor é um conjunto fechado: **5, 7 ou 10**, validado igual na entidade e nos dois DTOs. `dueDay` limitado a 1–28 em todas as camadas
- Pivô de cartão de crédito: abandonada a ideia de reproduzir parcelamento com cálculo próprio na entidade de cartão. Compra parcelada agora é uma recorrência comum com `totalAmount`/modo de valor total, que gera as parcelas mês a mês e se autodesativa ao passar do `endDate` (`RecurringTransaction`, `GenerateRecurringTransactionsJobService`)
- `BaseAccount`: lógica de crédito/débito de saldo unificada e reaproveitada por `CashAccounts`, `CheckingAccount`, `InvestmentAccount` e `CreditCardAccount` (antes duplicada em cada entidade)

### Adicionado

- Categorias de sistema com ID fixo (`SYSTEM_CATEGORY`) para transferências (`Transferência`) e pagamento de fatura (`Cartão de Crédito`). O backend as atribui sozinho, usando a constante direto — sem consultar o banco. Substitui o UUID que estava hardcoded no DTO de pagamento de fatura e que só existia no banco onde o seed o tinha gerado; agora o mesmo ID é contrato, garantido pela migration `0013` e pelo seed
- `PayCreditCardInvoiceService` aceita `month`/`year`, ancorando o pagamento no fim do ciclo quando a fatura alvo já fechou — sem isso, quitar em agosto a fatura de julho lançava o pagamento no ciclo de agosto e a fatura de julho nunca refletia nada
- Suporte a modo de valor total (`totalAmount`) em transações recorrentes, permitindo cadastrar uma compra parcelada informando o total e o número de parcelas
- Autodesativação de recorrências ao atingir `endDate`
- Erros de domínio tipados: `MissingCategoryError`, `InvalidClosingDaysBeforeDueError`, `InvalidDueDayError`
- Migrations `0012` e `0013` passam a migrar o dado existente, não só o schema: a `0013` cria as categorias de sistema, reponta duplicatas e preenche `category_id` das linhas órfãs antes do `SET NOT NULL`; a `0012` converte `closing_day` em `closing_days_before_due` antes do `DROP COLUMN` e ajusta `due_day` acima de 28. Ambas são idempotentes e foram testadas contra Postgres 16 em quatro cenários

### Corrigido

- `GenerateRecurringTransactionsJobService`: uma recorrência com dado inválido travava o job diário inteiro num laço infinito. O caminho de erro recalculava a data sem marcar a recorrência como gerada, então `calculateNextGenerationDate` devolvia sempre a mesma data, e o `generationCount` não incrementado impedia o guard de segurança de disparar. Agora a recorrência inválida é logada uma vez e abandonada, e as demais do batch seguem
- `GenerateRecurringTransactionsJobService`: a paginação chamava `listNeedingGeneration` sempre com offset 0, repetindo a mesma consulta enquanto viessem páginas cheias
- `UpdateAccountService`: o retorno de `validateCreditCardFields()` era descartado — limite de crédito ou datas de fatura inválidos eram silenciosamente ignorados e a API respondia 200 como se tivesse salvo
- `CreditCard.create`: `closingDaysBeforeDue ?? null` num campo tipado como `number` deixava um `undefined` escapar da validação e virar `NaN` no cálculo do ciclo
- `GetCreditCardInvoiceService.totalAmount` não descontava pagamentos parciais já feitos no ciclo atual, podendo mostrar um valor de fatura maior do que o saldo real aceito por `payInvoice()` (issue #41). Também trocados `new Error(...)` genéricos por erros de domínio tipados em `CreditCardAccount`, `CashAccounts`, `CheckingAccount`, `InvestmentAccount` e `BaseAccount`, que antes viravam 500 opaco em vez da mensagem de validação real
- Pipeline de CI/CD e semantic-release agora também roda na branch `develop`, usada como staging antes do deploy automático em `main` (Render aponta pra `main`)

### Testes

- Specs alinhados ao pivô: as factories de `Transaction`/`RecurringTransaction` estavam duplicadas em cada arquivo e nenhuma passava `categoryId`, o que derrubou 5 suítes (17 testes) e deixou 38 erros de `tsc` — todos em `.spec.ts`
- Corrigidos specs que validavam a coisa errada: `update-account.dto.spec.ts` redefinia uma cópia local do schema Zod em vez de importar o real; `CreditCardAccount.spec.ts` tinha um caso cujo nome não descrevia o que ele testava; `create-account.service.spec.ts` afirmava um comportamento que o pivô havia invertido
- Restaurados o happy path de TRANSFER em `create-transaction.service.spec.ts` e o `describe('updateInvoiceDates()')` em `CreditCardAccount.spec.ts`, apagados durante o pivô
- `RecurringTransaction.create()` ganhou a validação de `categoryId` em runtime, que existia só no tipo

### Documentação

- `docs/MELHORIAS.md`: riscos e melhorias levantados durante essa rodada e deixados fora do escopo — com destaque para as migrations `0012`/`0013`, que alteram colunas sem migrar o dado existente

---

## [0.11.0] — 2026-05-03

### Adicionado

- Schema inicial de banco de dados para contas, categorias e transações via migration

### Corrigido

- `CreditCardInvoicePresenter`: `pendingAmount` agora incluso na resposta HTTP
- `GetCreditCardInvoiceService`: cálculo de `pendingAmount` e lógica de `availableLimit` corrigidos
- `CreditCardAccount`: `creditLimit` e `closingDaysBeforeDue` agora aceitam `null`
- `CreateAccountService`: validação de `creditLimit` null corrigida
- `UpdateAccountService`: `closingDaysBeforeDue` opcional e nullable em `updateAccountSchema`
- `AccountPresenter`: valores null de `creditLimit` e `availableLimit` tratados corretamente
- `account.mapper`: melhoria no tratamento de null em propriedades de cartão
- Rota de toggle de status renomeada de `PATCH /transaction/recurring/:id/status` para `PATCH /transaction/:id/status`

---

## [0.10.0] — 2026-05-01

### Adicionado

- Cobertura abrangente de testes unitários em todos os módulos:
  - Entidades: `User`, `RefreshToken`, `Transaction`, `RecurringTransaction`, `Subscription`, `Category`, `Workspace`, `WorkspaceInvite`, `WorkspaceUser`
  - Services: `CreateTransaction`, `DeleteTransaction`, `FindTransactionById`, `ListTransactions`, `ToggleTransactionStatus`, `PayCreditCardInvoice`, `CreateUser`, `GetProfile`, `LoginUser`, `RefreshToken`, `CreateWorkspace`, `DeleteWorkspace`, `FindWorkspaceById`, `ListWorkspaces`, `AddUserToWorkspace`, `RemoveUserFromWorkspace`, `SwitchWorkspace`, `UpdateWorkspace`, `ListCategories`, `ListAccounts`, `FindAccountById`, `GetCreditCardInvoice`, `UpdateAccount`
  - DTOs: `CreateUserRequest`, `LoginUserRequest`, `CreateTransactionRequest`, `CreateWorkspaceRequest`

---

## [0.9.0] — 2026-04-26

### Adicionado

- `FindMonthSummaryService`: resumo mensal com cálculo de variação percentual em relação ao mês anterior
- Coluna `time_zone` em `workspaces` e `workspace_users` para suporte a fuso horário por usuário
- `DateProvider` como classe abstrata com métodos adicionais de manipulação de datas

### Alterado

- `GenerateRecurringTransactionsJobService`: timezone agora passado para `calculateNextDateService`
- `WorkspaceRepository`: `findManyByUserId` renomeado para `findOwnedByUserId`
- Entidades: método `reconstitute` renomeado para `restore` para maior clareza semântica
- `TransactionMapper`: usa `restore` no lugar do construtor direto
- Handlers renomeados para Services em todos os módulos para consistência de nomenclatura

---

## [0.8.0] — 2026-04-25

### Adicionado

- Entidades de domínio distintas: `CheckingAccount`, `CreditCardAccount`, `InvestmentAccount`
- Tipo `AnyAccount` para unificar os três tipos de conta na API
- `UpdateWorkspaceUserService`: atualização de roles com verificação de autorização

### Alterado

- `AccountRepository` e `AccountPresenter` atualizados para usar `AnyAccount`
- `CreateAccountService`, `UpdateAccountService`, `ListAccountsService` reescritos como services (substituindo handlers)

---

## [0.7.0] — 2026-04-22

### Corrigido

- `tsconfig.json`: paths de módulos atualizados para resolução correta
- `DeleteWorkspaceHandler`: extração de parâmetros corrigida no controller

---

## [0.6.0] — 2026-04-08

### Adicionado

- `availableLimit` exposto no presenter de `CreditCardInvoice`
- Auto-derivação de status da transação a partir da data no `CreateTransactionService` e na entidade `Transaction`

### Corrigido

- Reports de cash flow e balance evolution excluem transações de cartão de crédito
- Reversão de saldo corrigida com base no tipo de transação (entrada/saída)
- Cálculo de próxima data para transações recorrentes ajustado

---

## [0.5.0] — 2026-03-31

### Adicionado

- Campo `title` em transações e transações recorrentes (criação, atualização, listagem, presenter)
- Preview de transação inclui `title` no presenter
- Testes para job de geração de recorrências e handlers de transações recorrentes

---

## [0.4.0] — 2026-03-11

### Adicionado

- Cobertura de testes para controllers e handlers de `Workspace`, `WorkspaceInvite`, `RecurringTransaction`
- Testes para `CreateRecurringTransactionController` e `DeleteRecurringTransactionController`

### Corrigido

- `FindRecurringTransactionController`: usa route parameters em vez de request body
- Validação de datas: `isNaN` substituído por `Number.isNaN` nos schemas de criação e atualização
- `RecurringTransactionPresenter`: campo `type` ausente adicionado na resposta

---

## [0.3.0] — 2026-03-05

### Adicionado

- `GetExpensesByCategoryHandler`: lógica de categorização de despesas com testes
- Cálculo de percentual arredondado para dois decimais nos reports

### Corrigido

- Handlers de workspace (`RemoveUserFromWorkspace`, `ListWorkspaces`, `CreateWorkspace`): ajustes de tipagem e formatação

---

## [0.2.0] — 2026-02-21

### Alterado

- Projeto renomeado de **Lastro** para **Nomina** (configs, título da API, variáveis de ambiente)
- Workflow de CI/CD ajustado para branch `main`

---

## [0.1.0] — 2026-02-01

### Adicionado

- CRUD completo de **Contas** (`CheckingAccount`, cartão de crédito): criação, listagem, busca, atualização, exclusão
- CRUD completo de **Categorias**: criação, listagem, busca, atualização, exclusão
- Categorias padrão de despesa e receita provisionadas automaticamente por workspace
- Índices no banco de dados em `transactions.account_id` para melhoria de performance
- Repositórios de `Account` e `Category` integrados ao `DatabaseModule`
- Workspace: CRUD completo com gerenciamento de usuários (convite, remoção, troca, atualização de role)

### Corrigido

- `TransactionMapper`: mapeamento de `recurringId` corrigido

---

## [0.0.1] — 2026-01-26

### Adicionado

- Estrutura inicial do projeto (NestJS + Drizzle ORM + PostgreSQL + Redis)
- Módulos base: `User`, `Workspace`, `Auth` (JWT com refresh token)
- Autenticação com `accessToken` e `refreshToken`; payload: `{ sub, workspaceId, role }`
- CRUD de **Transações** e **Transações Recorrentes** com job de geração automática (cron)
- **Reports**: evolução de saldo, evolução de fluxo de caixa, despesas por categoria
- Multi-tenancy: todo recurso filtrado por `workspaceId` extraído do token JWT
- Swagger disponível em `/api` no ambiente `dev`
- Contratos da API: dinheiro em centavos inteiros (`bigint`), datas no formato `YYYY-MM-DD`
