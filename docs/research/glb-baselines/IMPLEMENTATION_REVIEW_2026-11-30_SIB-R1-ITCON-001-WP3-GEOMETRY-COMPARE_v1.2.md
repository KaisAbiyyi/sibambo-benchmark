# IMPLEMENTATION REVIEW — SIB-R1-ITCON-001 WP3 Geometry Comparator v1.2

| Field | Value |
| --- | --- |
| Review ID / version | `SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE` · v1.2 |
| Date | 2026-11-30 00:39 WIB (Asia/Jakarta) |
| Reviewer | GPT-6.2 Sol, High reasoning. Verified from this Codex session's recorded turn context. The reviewer and the WP-G1 implementer worked in separate sessions. |
| Scope | Independent WP-G4 verdict for Benchmark commit G `20734d132edf3ca7742b4959781d982047d1937c` against base `5d089c82ec0f0ffc2c7531cd22133e05ba31d50d`. |
| Governing records | Plan v1.0 (`MASTER_IMPLEMENTATION_PLAN_2026-11-28_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.0.md`) · Implementation summary v1.2 (`IMPLEMENTATION_SUMMARY_2026-11-29_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.2.md`) |
| Supersedes | Review v1.1 (`IMPLEMENTATION_REVIEW_2026-11-28_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.1.md`) as the WP-G4 decision record. The prototype measurements and historical production verdict retain their original scope. |
| Verdict | **BLOCK — G `20734d132edf3ca7742b4959781d982047d1937c` belum diterima untuk produksi WP3.** |

## Temuan dan keputusan

### P1 — I1 gagal untuk GLB dengan posisi finite pada batas radius

D1 mengunci radius inklusif berdasarkan `Math.hypot`. G memenuhi rumus itu. I1 juga mengunci kesetaraan field terhadap oracle lama untuk posisi finite. Sebuah pasangan GLB sintetis yang diterima `parseGlb` dan berhasil didekode oleh `summarizeGeometry` menghasilkan beda **90°** pada `normalDeviationDegreesMax`. Kedua GLB berisi primitive segitiga dengan normal unit. Reference memiliki 8 vertex dan candidate 9 vertex, masing-masing dengan 3 segitiga.

| Nilai | Oracle `5d089c8` | G `20734d1` |
| --- | ---: | ---: |
| `bboxDiagonal` | 2 | 2 |
| `positionDeviationMax` | 0.499999999 | 0.499999999 |
| Radius normal | 1 | 1 |
| `normalDeviationDegreesMax` | **90** | **0** |

Untuk candidate di `x = 0.9999999999999999`, pengurangan terbulat terhadap reference di `x = 2` memberi jarak `1`. Normal kedua vertex itu sama. Grid lama memiliki ukuran sel `1` dan `reach = 1`. Query jatuh pada sel `0` dan reference tersebut pada sel `2`, sehingga `PointGrid.within` melewatkannya dan hanya melihat normal ortogonal untuk query ini. K-d tree tetap mengunjungi reference tersebut dan predikat inklusif menerima jarak `1`. Probe menghasilkan sel dan daftar indeks oracle yang membuktikan jalurnya. Generator GLB dan probe (`legacy-edge-glb.ts`) · Hasil probe (`legacy-edge-glb.log`)

Bagian edge case pada plan memang memilih bola matematis untuk keanggotaan grid di batas ULP. Bagian itu juga mengandalkan gate 21 receipt untuk menampakkan divergensi. Probe membuktikan bahwa divergensi yang dapat masuk melalui decoder tetap terjadi saat gate itu lulus. Saya menerapkan I1 sesuai bunyinya untuk posisi finite. Cakupan kesetaraan yang lebih sempit memerlukan keputusan eksplisit karena keluarga M08–M24 belum punya receipt lengkap sebagai pembanding.

**Handoff BLOCK → REVIEW/PLAN.** Kunci satu kontrak sebelum perubahan berikutnya. Jika I1 tetap universal, selesaikan konfliknya dengan D1 dan tetapkan perilaku kompatibilitas legacy pada batas tersebut. Jika bola matematis tetap normatif, revisi I1 untuk menyebut pengecualian batas yang diizinkan dan cakupan kesetaraan historis. Dalam kedua jalur, jadikan pasangan GLB ini regresi dengan nilai normal yang dipilih secara eksplisit, ulangi gate G1 dan G2 untuk SHA yang diajukan, lalu minta WP-G4 independen menilai SHA tersebut sebelum WP-G5.

### Pelepasan visitor pada C-G1 diterima

Checksum prototipe cocok. Setelah rename yang dipatok, bagian pohon pada `aa0a51e5b061c0346a2347f1a49d78e376807290` sama byte demi byte dengan prototipe. Selisih produksi dari parent tersebut ke G terbatas pada no-op bersama dan reset `visit` dalam `finally`. `forEachWithin` melepas closure setelah scan lengkap, early stop, atau throw. Probe sebelum/sesudah menunjukkan parent masih memegang closure pada ketiga jalur, sedangkan G mengembalikan properti ke visitor idle. Jumlah kunjungan dan identitas exception tetap sama pada probe. Cache Standard kini tidak memegang array atribut kandidat sebelumnya melalui callback tersebut. Ini verifikasi referensi pada instance. Peak RSS dan waktu garbage collection belum diukur. Pengecualian atas salinan verbatim C-G1 diterima sesuai follow-up pengguna yang tercatat di summary v1.2. Probe lifetime (`visit-lifetime.ts`) · Hasil (`visit-lifetime.log`)

## Pemeriksaan kontrak pada G

| Kontrak | Hasil dan bukti |
| --- | --- |
| D1 | PASS pada definisi metrik. `compareGeometry` melakukan Hausdorff dua arah, candidate dahulu, lalu max-min UV dan normal untuk reference di dalam radius yang dipatok. Kesesuaian hasil dengan oracle diperiksa tersendiri di I1. |
| D2 | PASS. `kdSelect` memakai pivot median-of-three dan partisi tiga arah. `KdTree` memilih sumbu dengan spread terbesar, membangun median secara iteratif dengan permutasi `Uint32Array`, dan memakai leaf maksimum 8 vertex. Diff tidak mengubah dependensi. |
| D3 | PASS untuk summary hasil decoding. Bound Hausdorff berhenti hanya setelah menemukan jarak yang memenuhi current max. Min atribut yang sudah mencapai current worst tidak dapat menaikkan worst. `allFinite` memagari early exit per atribut, sehingga array non-finite tetap discan penuh. T6 mencocokkan NaN normal terhadap oracle. |
| D4 | PASS. Ekspresi dan urutan operand `Math.hypot`, UV, dot dan clamp/angle tetap sesuai plan. Akumulasi min/max atribut serta perlakuan terhadap UV non-finite cocok dengan kontrak. |
| D5 | PASS. `nn` dan `rw` memangkas far child memakai batas dikalikan `1 + 1e-9`. `Infinity` tidak memangkas. Tes brute force nearest dan range lulus. |
| D6 | PASS di cabang perbandingan nonempty. Guard memeriksa kedua array sebelum membangun tree dan menghasilkan error yang dipatok. T5 menjalankan kasus NaN pada candidate. Jalur penanganan FAIL di `convert.ts` dan `verify.ts` ditelusuri secara statis. Guard existing untuk sisi kosong tetap menghasilkan deviasi `null`. |
| D7 | PASS secara statis. `WeakMap` dikunci oleh identitas `Float64Array` dan `convert` memakai summary Standard yang sama sepanjang langkahnya. Pembangunan tree memutasi permutasi internal. Jalur benchmark menggunakan array sumber untuk baca. Pelepasan visitor dibuktikan terpisah di atas. |
| D8 | PASS. `PointGrid` byte-identik dan tetap diekspor. Oracle test adalah salinan byte-identik blok base setelah rename function dan header yang dipatok. Perbandingan produksi memakai k-d tree. |
| D9 | PASS. Tidak ada perubahan pada decoding dan summarization, caller, resep, pin atau schema receipt. |
| I1 | **FAIL**. 21/21 receipt historis dan tes perbandingan yang dipatok cocok. Fixture GLB di atas memberi counterexample terhadap kesetaraan untuk seluruh posisi finite. |
| I2 | PASS. Blok return dan tipe byte-identik, termasuk nama dan urutan field. Penghitungan ulang riil juga memeriksa 16 key dan urutannya. |
| I3 | PASS. Diff berisi tepat `tooling/glb-baselines/src/geometry.ts`, `tooling/glb-baselines/test/geometry.test.ts` dan `tooling/glb-baselines/test/legacy-compare-geometry.ts`. `git diff --check 5d089c82 20734d13` dan status worktree bersih. |
| I4 | PASS. Perbandingan blob mengonfirmasi prefix, tipe, `sameList`, metadata dan return lama identik. Prefix mencakup `PointGrid`, `summarizeDocument`, `decodingIo`, `readDocument` dan `summarizeGeometry`. SHA-256 `geometry.ts` base `4c45b99fb8980342516751aaa134b10003b99a7a028fae6fec385cac19194ab4`. |

## G1, G2 dan distribusi fixture

- **G1 lulus lokal di Windows.** `bun test` dengan Bun 1.3.14 memberi **87 pass, 1 skip, 0 fail**, 88 tes di 9 file. `bunx --no-install tsc -p .` keluar 0. Tes gltfpack binary terlewati karena `SIB_TEST_GLTFPACK` kosong. Summary v1.2 mencatat hasil terpisah dengan Bun 1.4.4. T7 menyelesaikan test case dalam 4,05 detik, termasuk pembuatan input, dan lulus batas internal 20 detik. Suite ini menjalankan acceptance sintetis dan CLI lokal.
- **T3 dan T7 benar-benar memadatkan grid lama.** Probe menggunakan generator dan seed dari blob G serta rumus cell/key base. Setiap input T3 menempati dua bucket. Bucket reference utama menampung 5.183–5.372 vertex dan bucket candidate utama menampung 1.500 vertex untuk seed 2–8, atau 5.281 untuk seed 1. Pada T7 kedua sisi juga menempati dua bucket. Bucket utama menampung 199.999 dari 200.000 vertex di setiap sisi. Dengan `reach = 1`, neighbourhood query T7 rata-rata mencakup sekitar 199.998 entri bucket pada kedua arah. Angka itu adalah hitungan entri menurut struktur grid. T7 menjalankan comparator baru pada jalur posisi tanpa atribut dan tanpa menjalankan comparator lama penuh. Pengukuran fixture (`grid.log`)
- **G2 lulus untuk 21 receipt historis.** SHA-256 JSONL yang diserahkan adalah `f732568faa742bedc0436ce635e59414b7a04111c0aeed67f78cc7262b248588`. Isinya 21 baris M01–M07 cocok, satu baris `NO_RECEIPT` dan ringkasan nol mismatch. Rerun independen membaca Standard dan ketiga derivative per model dari path receipt. Rerun memeriksa 16 field, urutan key dan `Object.is` untuk angka, termasuk angka nested. Hasil **21/21 cocok**. Receipt historis semuanya memiliki UV deviation `null`. Coverage UV dengan nilai terukur berasal dari T3 seed genap. JSONL yang diserahkan (`receipt-equivalence.jsonl`) · Hasil rerun (`verify-receipts.log`)
- **M08 staged lulus gate pengukuran G2.** Rerun menemukan **3.676.658** vertex kandidat, posisi **0.008322941008122227**, normal **0.555377518557536°**, waktu comparator **56,99 detik** dengan batas 120 detik. JSONL yang diserahkan mencatat **53,55 detik**. Keduanya mengukur Meshopt staged setelah decoding. Tidak ada receipt konversi yang committed untuk M08. Waktu encode, waktu keluarga penuh, reproducibility M09–M24 dan peak memory M18 dalam `convert` belum dibuktikan. Hasil rerun (`verify-receipts.log`)

## Hosted CI dan status produksi

GitHub mengonfirmasi [PR #32](https://github.com/KaisAbiyyi/sibambo-benchmark/pull/32) merged ke `work/sib-r1-wp3/xkt` pada 2026-11-29 23:33:52 WIB sebagai `b6f3aa29ee1de248004db510eeae75696d252bad`. Parent adalah base dan G, dengan tree `d32be73fdeb840460cdec0f1214d7698a474d6d9` yang sama dengan G. Merge sudah terjadi sebelum verdict independen ini. Pernyataan bahwa PR masih draft pada summary v1.2 mencatat status historisnya.

Pada SHA G, GitHub API mengembalikan 0 Actions run dan 0 check run. Commit status Vercel gagal karena author tidak memiliki akses proyek. Pada merge SHA, dua workflow Actions berstatus **failure**. Keempat job Ubuntu/Windows tidak mulai menurut anotasi resmi GitHub tentang billing atau spending limit. Status hosted untuk eksekusi tes **NOT RUN**, dengan kegagalan infrastruktur tercatat. Tes lokal dan merge memiliki catatan bukti masing-masing. Closure CI repo memerlukan run hosted yang benar-benar berjalan setelah akses runner pulih. [GLB baselines](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46284727095) · [Five-way browser integration](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46284727100)

Tujuan induk tetap menyelesaikan WP3 dengan 24 hasil keluarga dalam budget 6 jam per keluarga. Pemeriksaan menemukan **7/24** `family-result.json` yang sudah committed, M01–M07. Worktree dan bukti produksi dipertahankan. G1/G2 lulus dalam batas di atas. **WP-G4 BLOCK.** WP-G5 dan WP-G6 tetap menunggu instruksi terpisah. Deliverable berikutnya adalah kontrak kompatibilitas yang eksplisit dan verdict independen yang menerima satu SHA, dengan kasus radius ini telah menjadi bagian dari acceptance. Owner kemudian memberi start untuk WP-G5 setelah gate tersebut tertutup. Tidak ada gate SketchUp atau perangkat fisik untuk WP-G4.

## Revision history

| Version | Date (Asia/Jakarta) | Change |
| --- | --- | --- |
| v1.0 | 2026-11-28 | Review awal atas hambatan produksi lama. |
| v1.1 | 2026-11-28 | Koreksi penyebab, hasil profiling dan bukti prototype untuk PLAN. |
| v1.2 | 2026-11-30 | Verdict WP-G4 pada G. Pengecualian cleanup diterima, G diblokir oleh counterexample I1, dan identitas merge serta batas CI hosted dicatat. |

Salinan untuk repositori privat Benchmark. Nama artifact merujuk ke workspace review. Data model, log mentah, dan receipt tetap disimpan di workspace lokal.
