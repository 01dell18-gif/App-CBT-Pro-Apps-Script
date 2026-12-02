# ARSITEKTUR, TEKNIK PEMBUATAN & KONTROL DEPLOYMENT WEB CBT PRO

Dokumentasi menyeluruh arsitektur perangkat lunak, pola *True Multi-Page Standalone HTML*, struktur basis data 12-sheet Google Spreadsheet, teknik *Database-Driven Configuration*, alur push otomatis menggunakan `clasp`, kontrol rilis produksi tanpa mengubah URL, serta panduan adopsi (*blueprint*) untuk membangun aplikasi web berbasis Google Apps Script.

---

## 📌 1. Klasifikasi & Pilar Teknik Arsitektur (CBT Pro v2.4.0)

Aplikasi **CBT Pro** dibangun 100% *serverless* di atas ekosistem Google Workspace (**Google Apps Script V8 + Google Sheets + Google Drive**) dengan 12 pilar arsitektur utama:

1. **True Multi-Page Standalone HTML Architecture**: Setiap menu/halaman (total **18 file halaman**) berdiri sendiri sebagai dokumen HTML utuh (`<!DOCTYPE html> ... </html>`) tanpa bergantung pada satu file wadah SPA (`Index.html`).
2. **Server-Side Template Inclusion (`<?!= include(...) ?>` Scriptlet Pattern)**: Komponen bersama (`HeadAssets`, `StyleCSS`, `Sidebar`, `Header`, `CommonOverlays`, `ModalVersion`, `AppJS`, `AppExamJS`) tidak diduplikasi, melainkan dikompilasi di sisi server oleh Google Apps Script sebelum dikirim ke browser.
3. **Query Parameter Routing (`?page=...`) & Safe Iframe Sandbox Navigation**: Perpindahan antar halaman HTML menggunakan query string nyata pada URL induk (`/exec?page=...`) melalui `<a target="_top">` serta `navigateTo()` yang tahan blokir sandbox `script.googleusercontent.com`.
4. **Page-Scoped Flexible Single-RPC Boot & Client SWR Cache**: Endpoint `getTeacherPageData(token, page, params)` hanya membaca sheet yang relevan dengan halaman aktif. Di sisi klien, cache `sessionStorage` berpola **SWR (Stale-While-Revalidate)** menampilkan halaman instan (0ms) lalu menyinkronkan data terbaru di latar belakang tanpa memblokir UI.
5. **High-Speed Database Engine (Memoization, Per-Sheet Granular Cache & Batch Writes)**: `getActiveSpreadsheetId_()` membaca ID tanpa memanggil `openById()` saat cache HIT, `invalidateSheetCache_(sheetName)` hanya menyegarkan cache tabel yang berubah, dan operasi massal (`upsertSettingsBatch_`, `batchUpdateRowsByKey_`, `deleteRowsWherePredicate_`) memangkas puluhan panggilan Google Sheets menjadi 1 transaksi batch.
6. **Spreadsheet-Driven Relational Database (12 Tab Sheet), Health Sync & `LockService`**: Seluruh entitas master, bank soal, ujian, jawaban real-time siswa, sesi token, dan log pelanggaran disimpan terstruktur dengan penguncian transaksi (`LockService`), sinkronisasi kolom header otomatis tanpa hapus data lama, serta pembersihan sesi kadaluarsa (`purgeExpiredSessions_`).
7. **100% Database-Driven Configuration (Zero-Hardcode Branding & Credentials)**: Logo sekolah, folder Google Drive, identitas instansi, akun guru, dan akun siswa **tidak di-hardcode** di dalam file `.gs`/`.html`. Semuanya dibaca dari Spreadsheet, di-render langsung saat SSR (zero-flicker + preload Portal), dan dapat diubah melalui menu *Identitas Sekolah & Sistem*.
8. **First-Admin Database Activation & Dynamic Database Portability**: Saat tabel `Teachers` masih kosong, halaman login otomatis menampilkan formulir aktivasi admin pertama langsung ke database. Admin juga dapat memindahkan database ke Google Spreadsheet lain tanpa menyentuh kode.
9. **Exam Engine Mandiri (4 Tipe Soal + MathJax + Auto-Save + Server Timer)**: Mendukung Pilihan Ganda (PG), Pilihan Ganda Kompleks (PGK), Menjodohkan, dan Benar/Salah dengan pratinjau LaTeX MathJax, auto-save instan (dengan cache metadata peserta aktif sehingga 0 baca `ExamParticipants`), dan timer terpusat server.
10. **Anti-Cheat Enforcement Engine**: Deteksi pindah tab (`visibilitychange`), keluar jendela (`blur`), blokir klik kanan & pintasan keyboard DevTools/salin-tempel, Web Audio API beep alarm, watermark identitas siswa, dan *Single-Login Lock* (harus di-reset proktor jika login ganda).
11. **Word `.docx` Question Importer & Psychometric Item Analysis**: Parser OOXML `.docx` + ekstrak gambar ke Drive, analisis Indeks Kesukaran ($P$), Daya Pembeda ($D$ 27%), pengecoh mati, SheetJS `.xlsx`, serta cetak Kartu Ujian 2 kolom A4 & Daftar Hadir.
12. **Clasp CI/CD Auto-Push & Production Deployment Control**: Validasi sintaks Node.js lokal dan sinkronisasi/deploy otomatis ke URL produksi yang tetap via `@google/clasp`.

---

## 🏗️ 2. Gambaran Umum Arsitektur & Struktur File

Seluruh kode sumber berada di dalam folder `src/` (diatur sebagai `rootDir` pada `.clasp.json`):

```mermaid
graph TD
    subgraph ClientLayer["🖥️ Lapisan Klien (18 Halaman Standalone HTML)"]
        PublicPages["Publik: Portal.html & Login.html"]
        TeacherPages["Panel Guru (14 Halaman): Dashboard, Pengaturan, DataGuru, DataMapel, DataKelas, DataMurid, BankSoal, KelolaSoal, ImporWord, KelolaUjian, Laporan, AnalisisSoal, Monitoring, CetakAdmin"]
        StudentPages["Siswa: RuangSiswa.html & RunnerUjian.html"]
        SharedJS["Logika & UI Bersama: HeadAssets, StyleCSS, Sidebar, Header, CommonOverlays, ModalVersion, AppJS, AppExamJS"]

        PublicPages --> SharedJS
        TeacherPages --> SharedJS
        StudentPages --> SharedJS
    end

    subgraph ServerlessLayer["⚙️ Lapisan Backend (Google Apps Script V8 Engine)"]
        CodeGS["Code.gs (doGet Router, ROUTE_MAP, include Compiler, APP_VERSION)"]
        AuthGS["Auth.gs (RBAC, First-Admin Setup, Session Token, Single-Login Lock)"]
        MasterGS["MasterAPI.gs (Dashboard Bundle, CRUD Master, Excel Batch, DB Switcher)"]
        WordGS["QuestionWordAPI.gs (CRUD Bank/Soal & OOXML .docx Parser + Media Extractor)"]
        ExamGS["StudentExamAPI.gs (Exam Runner, Server Timer, Auto-Save, Grading, Anti-Cheat)"]
        AnalysisGS["ExamAnalysisAPI.gs (Psikometrik P & D 27%, Monitoring, Pindah Bank)"]
        DBGS["Database.gs (12-Sheet Schema, LockService, CacheService 60s, Drive Helper)"]

        CodeGS --> DBGS
        AuthGS --> DBGS
        MasterGS --> DBGS
        WordGS --> DBGS
        ExamGS --> DBGS
        AnalysisGS --> DBGS
    end

    subgraph StorageLayer["🗄️ Lapisan Penyimpanan (Google Workspace Cloud)"]
        SheetsDB[("Google Spreadsheet Database\n(12 Tab Sheet Terstruktur)")]
        DriveStore[("Google Drive Folder\n(Logo Sekolah & Gambar Soal)")]
        Props[("Script Properties\n(DB_SPREADSHEET_ID Aktif)")]

        DBGS -->|SpreadsheetApp| SheetsDB
        DBGS -->|DriveApp| DriveStore
        DBGS -->|PropertiesService| Props
    end

    SharedJS <-->|google.script.run RPC / HTTP ?page=...| CodeGS
    SharedJS -.->|Async RPC Calls| AuthGS
    SharedJS -.->|Async RPC Calls| MasterGS
    SharedJS -.->|Async RPC Calls| WordGS
    SharedJS -.->|Async RPC Calls| ExamGS
    SharedJS -.->|Async RPC Calls| AnalysisGS
```

### Peta Lengkap Berkas di `src/`

| Kategori | Nama Berkas | Peran |
| :--- | :--- | :--- |
| **Manifest** | `appsscript.json` | Konfigurasi runtime V8, zona waktu (`Asia/Makassar`), dan akses Web App (`ANYONE_ANONYMOUS`, eksekusi sebagai pemilik) |
| **Backend (.gs)** | `Code.gs` | Entry point `doGet(e)`, `ROUTE_MAP`, mesin `include()`, `getActiveBranding_()`, konstanta `APP_VERSION` |
| | `Database.gs` | Skema 12 sheet (`SCHEMA_DEF`), memoization, `invalidateSheetCache_()`, batch write helpers, `purgeExpiredSessions_()`, Drive helper |
| | `Auth.gs` | `getPublicPortalBundle()` (composite cache), `setupFirstAdmin()`, `loginUser()`, `validateSessionToken()`, `logoutUser()`, `requireRole_()` |
| | `MasterAPI.gs` | `getTeacherPageData()` (Page-Scoped Single-RPC), `getTeacherDashboardBundle()`, `saveSchoolSettings()` (batch), CRUD Master, impor Excel |
| | `QuestionWordAPI.gs` | CRUD Bank Soal & Butir Soal, generator template `.docx`, parser OOXML `.docx` & upload gambar ke Drive |
| | `StudentExamAPI.gs` | `getStudentDashboardBundle()`, `startOrResumeExam()`, server timer, auto-save jawaban, auto-grading 4 tipe soal, anti-cheat |
| | `ExamAnalysisAPI.gs` | `calculateExamItemAnalysis()`, rekap per mapel, detail jawaban peserta, `getExamMonitoringData()`, `moveQuestionToBank()` |
| **Partial Bersama** | `HeadAssets.html` | Favicon dinamis, Google Fonts Inter, FontAwesome 6.5.1, SheetJS (`xlsx`), dan MathJax 3 |
| | `StyleCSS.html` | Design system CSS, layout responsif mobile drawer, widget versi glassmorphism, style portal, dan aturan `@media print` |
| | `Sidebar.html` | Navigasi akordion 4 grup (`<a target="_top">`), highlight halaman & grup aktif via server scriptlet, tombol versi & logout |
| | `Header.html` | Topbar admin: tombol drawer mobile, nama sekolah & TP, tombol pintasan Web Publik, badge versi, dan tombol Segarkan |
| | `CommonOverlays.html` | `#loadingOverlay`, `#toastContainer`, `#universalModal`, `#authGuardOverlay`, serta bootstrap variabel global dari server |
| | `ModalVersion.html` | Popup informasi versi & timeline catatan rilis (mengambil `<?= appVersion ?>` dan `<?= appReleaseDate ?>` dari `Code.gs`) |
| | `AppJS.html` | Router klien MPA (`buildPageUrl`, `navigateTo`, `handleNavClick`), autentikasi, manajemen master, bank/editor soal, dan impor Word |
| | `AppExamJS.html` | Manajemen ujian, laporan & ekspor Excel, analisis butir soal, monitoring, cetak A4, lobby siswa, runner ujian & anti-cheat |
| **Halaman Publik** | `Portal.html` | Web publik awal (`?page=portal`): session bar pratinjau admin, jadwal ujian live, tata tertib, tipe soal, FAQ, & badge versi |
| | `Login.html` | Halaman login (`?page=login`): form login guru/siswa, form aktivasi admin pertama (bila DB kosong), deteksi sesi aktif |
| **Halaman Guru (14)** | `Dashboard.html` | `?page=dashboard` — Ringkasan statistik, tombol cepat Web Publik/Impor Word/Buat Ujian, & tabel ujian terbaru |
| | `Pengaturan.html` | `?page=pengaturan` (alias `?page=identitas`) — Identitas sekolah, pratinjau & upload logo, ganti folder Drive & Spreadsheet DB |
| | `DataGuru.html` | `?page=guru` — CRUD guru pengelola & mata pelajaran diampu |
| | `DataMapel.html` | `?page=mapel` — CRUD kode & nama mata pelajaran |
| | `DataKelas.html` | `?page=kelas` — CRUD rombongan belajar & tingkat kelas |
| | `DataMurid.html` | `?page=siswa` — CRUD siswa, download template `.xlsx`, impor massal Excel, & reset status login |
| | `BankSoal.html` | `?page=bank-soal` — CRUD bank soal dengan topik & tujuan pembelajaran |
| | `KelolaSoal.html` | `?page=soal` — Filter multi-kriteria & editor 4 tipe soal (rich text, LaTeX MathJax, gambar soal & opsi) |
| | `ImporWord.html` | `?page=impor-word` — Download template `.docx`, upload & pratinjau hasil ekstraksi gambar/teks, validasi & commit |
| | `KelolaUjian.html` | `?page=ujian` — Pengaturan jadwal, token ujian, KKM, acak soal/opsi, serta pilihan soal acak atau manual |
| | `Laporan.html` | `?page=hasil` (alias `?page=laporan`) — Rekap nilai, peringkat, ketuntasan KKM, detail jawaban, ekspor Excel & cetak PDF |
| | `AnalisisSoal.html` | `?page=analisis` — Evaluasi Indeks Kesukaran ($P$), Daya Pembeda ($D$ 27%), pengecoh mati, & grafik distribusi |
| | `Monitoring.html` | `?page=monitoring` — Pantau status pengerjaan real-time, jumlah & detail waktu pindah tab, serta reset kunci login |
| | `CetakAdmin.html` | `?page=cetak` — Cetak Kartu Peserta Ujian 2 kolom A4 dan Daftar Hadir Ujian dengan kop & TTD kepala sekolah |
| **Halaman Siswa (2)** | `RuangSiswa.html` | `?page=ruang-siswa` (alias `?page=siswa-dashboard`) — Daftar ujian aktif untuk kelas siswa, input token, & riwayat nilai |
| | `RunnerUjian.html` | `?page=runner-ujian` — Lembar pengerjaan ujian ber-watermark, navigator nomor soal, tanda ragu-ragu, & proteksi anti-curang |

---

## 🧩 3. Bedah Teknik: True Multi-Page Standalone HTML + Scriptlet Pattern

Berbeda dengan SPA (*Single Page Application*) yang menumpuk seluruh menu dalam satu `Index.html` menggunakan `display: none`, **CBT Pro v2.4.0** memisahkan setiap menu menjadi file `.html` utuh yang berdiri sendiri.

### Kerangka Standar Halaman Menu Guru (Contoh `DataGuru.html`)

Setiap halaman memiliki tag dokumen HTML lengkap (`<!DOCTYPE html>`, `<html>`, `<head>`, `<body>`) dan hanya merender konten miliknya sendiri, sambil menginjeksi komponen bersama menggunakan scriptlet:

```html
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title><?= pageTitle ?> - <?= schoolName ?> | CBT Pro</title>
  <?!= include('HeadAssets'); ?>   <!-- CDN Fonts, FontAwesome, SheetJS, MathJax -->
  <?!= include('StyleCSS'); ?>     <!-- CSS Global & Responsif -->
</head>
<body data-page="<?= currentPage ?>" data-role="GURU">
  <section id="teacherAppView" class="app-layout">
    <?!= include('Sidebar'); ?>    <!-- Menu samping otomatis highlight & buka grup aktif -->
    <div class="main-area">
      <?!= include('Header'); ?>   <!-- Header atas dengan judul sekolah & pintasan portal -->
      <main class="content-body">
        <!-- Konten Khusus Halaman Ini (langsung tampil tanpa class hidden) -->
        <section id="tabTeachers" class="teacher-tab">
          ...
        </section>
      </main>
    </div>
  </section>

  <?!= include('CommonOverlays'); ?> <!-- Loading, Toast, Universal Modal, Auth Guard, State Server -->
  <?!= include('ModalVersion'); ?>   <!-- Popup Catatan Rilis -->
  <?!= include('AppJS'); ?>          <!-- Logika Inti, Routing MPA & CRUD -->
  <?!= include('AppExamJS'); ?>      <!-- Logika Ujian, Laporan, Analisis & Monitoring -->
</body>
</html>
```

### Jenis Scriptlet yang Digunakan

- `<?!= include('NamaFile') ?>` (**Force-Printing Scriptlet / Unescaped**): Menyisipkan blok HTML/CSS/JS dari file partial tanpa encoding karakter `<` atau `>`.
- `<?= variabel ?>` (**Printing Scriptlet / Escaped**): Mencetak nilai string dengan HTML-escaping otomatis (aman terhadap XSS), misalnya `<?= schoolName ?>`, `<?= appVersion ?>`, `<?= currentPage ?>`.
- `<?= currentPage === 'guru' ? 'active' : '' ?>`: Ekspresi kondisional di sisi server untuk menandai menu & grup akordion yang aktif sebelum HTML dikirim ke browser.

### Mesin Kompilator `doGet(e)` & `include()` di `Code.gs`

```javascript
var PAGE_ALIASES = {
  'identitas': 'pengaturan',
  'laporan': 'hasil',
  'siswa-dashboard': 'ruang-siswa'
};

var ROUTE_MAP = {
  'portal': { file: 'Portal', title: 'Portal Publik Ujian', group: '', role: 'PUBLIC' },
  'login': { file: 'Login', title: 'Login CBT Pro', group: '', role: 'PUBLIC' },
  'dashboard': { file: 'Dashboard', title: 'Dashboard Utama', group: 'main', role: 'GURU' },
  'pengaturan': { file: 'Pengaturan', title: 'Identitas Sekolah & Sistem', group: 'main', role: 'GURU' },
  // ... seluruh 18 rute halaman standalone
};

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var rawPage = String(params.page || 'portal').toLowerCase().trim();
  var normalizedPage = PAGE_ALIASES[rawPage] || rawPage;
  if (!ROUTE_MAP[normalizedPage]) normalizedPage = 'portal';

  var route = ROUTE_MAP[normalizedPage];
  _activePage = normalizedPage;
  _activeRoute = route;
  _activeParams = params;

  var branding = getActiveBranding_();
  var template = HtmlService.createTemplateFromFile(route.file);
  template.currentPage = _activePage;
  template.activeGroup = route.group;
  template.pageTitle = route.title;
  template.pageRole = route.role;
  template.params = _activeParams;
  template.appUrl = getAppUrl();
  template.appVersion = APP_VERSION;
  template.appReleaseDate = APP_RELEASE_DATE;
  template.schoolLogo = branding.schoolLogo;
  template.schoolName = branding.schoolName;
  template.fallbackLogo = FALLBACK_LOGO_URL;

  return template
    .evaluate()
    .setTitle(route.title + ' - ' + branding.schoolName + ' | CBT Pro')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}
```

---

## 🚦 4. Routing Multi-Page (`?page=...`), Iframe Sandbox & Null-Safety

### A. Tantangan Iframe Sandbox Google Apps Script

Web App Apps Script berjalan di dalam iframe terisolasi (`*.script.googleusercontent.com`) yang berada di bawah dokumen induk `script.google.com`.

1. **Untuk klik manual oleh pengguna** (Sidebar, Topbar, Portal, tombol Dashboard):
   Gunakan tautan HTML native dengan `target="_top"`:
   ```html
   <a href="<?= appUrl ?>?page=guru" target="_top"
      class="nav-item <?= currentPage === 'guru' ? 'active' : '' ?>"
      onclick="return handleNavClick(event, 'guru')">
     <i class="fa-solid fa-chalkboard-user"></i> Data Guru
   </a>
   ```
   Karena dipicu oleh klik asli pengguna (*user activation*) dan memakai `target="_top"`, browser memindahkan URL utama `/exec?page=guru` secara bersih tanpa *blank putih*.

2. **Untuk pengalihan halaman asinkron** (misal setelah RPC `loginUser`, `logoutUser`, atau `startOrResumeExam` selesai):
   Fungsi `navigateTo(page, params, fallbackLabel)` mencoba mengarahkan `window.top.location.href = url`. Namun, beberapa browser modern memblokir navigasi `window.top` yang terjadi di luar *user gesture* (`allow-top-navigation-by-user-activation`). Untuk mengantisipasinya, `navigateTo()` memasang **timer fallback 2,2 detik**: bila halaman belum berpindah, otomatis muncul modal berisi tombol `<a href="..." target="_top">` agar pengguna tidak pernah macet.

### B. Passing Parameter Antar Halaman

Halaman dapat mengirim konteks lewat query parameter URL yang disuntikkan ke `window.PAGE_PARAMS` melalui `CommonOverlays.html`:
- Dari `BankSoal.html` ke `KelolaSoal.html`: `navigateTo('soal', { bankId: bankId })` $\rightarrow$ membuka `?page=soal&bankId=...` dan otomatis memilih dropdown bank soal tersebut.
- Dari `KelolaUjian.html` ke `AnalisisSoal.html`: `navigateTo('analisis', { examId: examId })` $\rightarrow$ membuka `?page=analisis&examId=...` dan langsung memuat grafik serta tabel psikometrik ujian itu.
- Dari `RuangSiswa.html` ke `RunnerUjian.html`: `navigateTo('runner-ujian', { examId: examId })` (didukung `sessionStorage` sebagai cadangan).

### C. Page-Scoped Single-RPC Boot, SWR Cache & Defensive Null-Safety

Di arsitektur MPA, `AppJS.html` dan `AppExamJS.html` dimuat di semua halaman guru. Namun DOM halaman `DataGuru.html` **tidak memiliki** `#examsTableBody` atau `#setSchoolName`. Untuk membuat perpindahan antar halaman terasa instan & aman:
1. **Page-Scoped Single-RPC (`getTeacherPageData(token, page, params)`)**: Halaman `guru` hanya meminta `teachers` + `subjects`; halaman `pengaturan` hanya meminta `settings`; halaman `soal` langsung menerima `banks`, `subjects`, dan `questions` terfilter dalam **1 kali RPC** (tanpa panggilan beruntun).
2. **Client SWR Cache (`sessionStorage`) + Non-Blocking Sync**: Saat membuka menu yang pernah dikunjungi (< 5 menit), data langsung dirender dalam **0ms** tanpa layar loading overlay, lalu aplikasi melakukan sinkronisasi latar belakang dengan indikator `#headerSyncBadge`. Setiap mutasi data memanggil `clearClientCache()` sebelum `refreshTeacherData(true)`.
3. **SSR Preload Portal (`INITIAL_PORTAL_DATA`)**: Pada `?page=portal`, `doGet(e)` langsung menyisipkan bundel jadwal & branding ke halaman HTML sehingga portal publik tampil lengkap tanpa menunggu RPC tambahan, plus `debouncedLoadQuestions()` (350ms) saat mengetik filter topik soal.
4. **Null-Safety Guard**: Setiap fungsi perender DOM (`renderDashboardStats`, `populateMasterSelects`, `populateSettingsForm`, `renderTeachersTable`, `renderExamsTable`, `renderMonitoringRows`, dll.) wajib memeriksa keberadaan elemen targetnya terlebih dahulu (`var el = document.getElementById(...); if (!el) return;`).

### D. Auth Guard Fallback di Sisi Klien

Karena halaman HTML Apps Script di-render sebelum membaca `localStorage`, pengecekan token dilakukan saat `DOMContentLoaded`. Bila pengguna membuka halaman guru/siswa tanpa token valid, `showAuthGuard()` menampilkan overlay `#authGuardOverlay` dengan tombol `<a href="<?= appUrl ?>?page=login" target="_top">` sehingga akses tanpa sesi tetap tertangani rapi.

---

## 🗄️ 5. Arsitektur Database 12 Sheet & Konfigurasi 100% Database-Driven

### Skema Relasional Google Spreadsheet (`SCHEMA_DEF` di `Database.gs`)

```mermaid
erDiagram
    Settings {
        string Key PK
        string Value
    }
    Sessions {
        string SessionToken PK
        string RefID
        string Role
        string FullName
        string Username
        datetime CreatedAt
        datetime ExpiresAt
    }
    Teachers {
        string TeacherID PK
        string NIP
        string FullName
        string Username
        string Password
        string Phone
        string SubjectIDs
        datetime CreatedAt
    }
    Subjects {
        string SubjectID PK
        string SubjectCode
        string SubjectName
    }
    Classes {
        string ClassID PK
        string ClassName
        int GradeLevel
    }
    Students {
        string StudentID PK
        string NIS
        string NISN
        string FullName
        string ClassID FK
        string Username
        string Password
        boolean IsLoggedIn
        datetime LastLoginAt
    }
    QuestionBanks {
        string BankID PK
        string BankTitle
        string SubjectID FK
        int ClassLevel
        string TeacherID FK
        string Topic
        string LearningObjective
        datetime CreatedAt
    }
    Questions {
        string QuestionID PK
        string BankID FK
        string QuestionType
        string Difficulty
        number Weight
        string ScoringMode
        string QuestionText
        string QuestionImageURL
        string AnswerKey
        string Discussion
        json OptionsJSON
        datetime CreatedAt
    }
    Exams {
        string ExamID PK
        string ExamTitle
        string SubjectID FK
        string BankID FK
        string TeacherID FK
        string ClassIDs
        date ExamDate
        time StartTime
        time EndTime
        int DurationMinutes
        string SelectionMethod
        int QuestionCount
        json SelectedQuestionIDs
        string Token
        int MaxAttempts
        number KKM
        boolean RandomizeQuestions
        boolean RandomizeOptions
        boolean ShowScore
        boolean ShowDiscussion
        string Status
        datetime CreatedAt
    }
    ExamParticipants {
        string ParticipantID PK
        string ExamID FK
        string StudentID FK
        datetime StartTime
        datetime SubmitTime
        string Status
        json QuestionOrderSnapshot
        json OptionsOrderSnapshot
        int CorrectCount
        int WrongCount
        int UnansweredCount
        number TotalScoreObtained
        number TotalMaxScore
        number FinalGrade
        boolean IsPassed
        int CheatCount
    }
    StudentAnswers {
        string AnswerID PK
        string ParticipantID FK
        string QuestionID FK
        json AnswerJSON
        boolean IsDoubt
        number ScoreObtained
        datetime UpdatedAt
    }
    CheatLogs {
        string LogID PK
        string ExamID FK
        string ParticipantID FK
        string StudentID FK
        string ViolationType
        int Count
        datetime Timestamp
    }

    Classes ||--o{ Students : "berisi"
    Subjects ||--o{ QuestionBanks : "kategori"
    Teachers ||--o{ QuestionBanks : "penyusun"
    QuestionBanks ||--o{ Questions : "memiliki"
    QuestionBanks ||--o{ Exams : "sumber soal"
    Exams ||--o{ ExamParticipants : "peserta"
    Students ||--o{ ExamParticipants : "mengikuti"
    ExamParticipants ||--o{ StudentAnswers : "jawaban"
    ExamParticipants ||--o{ CheatLogs : "log pelanggaran"
```

### Prinsip Zero-Hardcode & Portabilitas Database

1. **Hanya `BOOTSTRAP_SPREADSHEET_ID` di Kode**: Satu-satunya ID eksternal di `Code.gs` adalah Spreadsheet bootstrap pemasangan awal (agar aplikasi tahu di mana membaca tabel `Settings`). Nilai aktifnya otomatis disimpan ke `PropertiesService.getScriptProperties()` dengan kunci `DB_SPREADSHEET_ID`.
2. **Hierarki Resolusi `getSpreadsheet_()`**:
   `ScriptProperties['DB_SPREADSHEET_ID']` $\rightarrow$ `ScriptProperties['CUSTOM_SPREADSHEET_ID']` $\rightarrow$ `SpreadsheetApp.getActiveSpreadsheet()` $\rightarrow$ `BOOTSTRAP_SPREADSHEET_ID`.
3. **Zero-Hardcode Logo, Drive Folder & Kredensial**:
   - Logo sekolah (`SCHOOL_LOGO`) dan folder upload media (`DRIVE_FOLDER_ID`) tidak ditanam di kode `.gs`/`.html`. Jika logo di database kosong, UI memakai ikon generik netral `FALLBACK_LOGO_URL`. Jika folder Drive belum diisi saat upload gambar, `getDriveFolder_()` otomatis membuat folder baru `"CBT Pro - Media"` dan menyimpan ID-nya ke sheet `Settings`.
   - Tidak ada akun admin bawaan (`admin123`, dsb.) di dalam kode. Saat sheet `Teachers` kosong, fungsi `isTeacherTableEmpty_()` memberitahu `Login.html` untuk memunculkan formulir **Aktivasi Admin Pertama** yang menulis akun langsung ke sheet `Teachers`.

---

## ⚙️ 6. Engine Ujian, Impor Word, Psikometrik & Performa

1. **Pengacakan & Snapshot Peserta**: Saat siswa memulai ujian (`startOrResumeExam`), urutan soal (`QuestionOrderSnapshot`) dan urutan opsi (`OptionsOrderSnapshot`) disimpan per peserta di sheet `ExamParticipants`. Jika koneksi putus lalu siswa *resume*, susunan soal dan opsi tetap konsisten.
2. **Timer Terpusat Server**: Sisa waktu selalu dihitung di server (`Math.min(startTime + duration, windowEndTime) - now`). Auto-save `saveStudentAnswer()` mengembalikan `remainingSeconds` aktual dari server agar jam perangkat lokal yang dimajukan/dimundurkan tidak bisa memanipulasi waktu ujian.
3. **Parser Word `.docx` Natif di Apps Script (`QuestionWordAPI.gs`)**: Menggunakan `Utilities.unzip()` untuk membaca `word/document.xml`, `word/_rels/document.xml.rels`, dan folder `word/media/`. Setiap gambar di dalam tabel/paragraf soal otomatis diunggah ke folder Google Drive sekolah lalu dikonversi ke URL thumbnail `https://drive.google.com/thumbnail?id=...&sz=w1000`.
4. **Analisis Psikometrik (`ExamAnalysisAPI.gs`)**: Menghitung Indeks Kesukaran ($P = \frac{\text{Skor Rata-rata}}{\text{Skor Maksimal}}$) dan Daya Pembeda ($D = P_{\text{Atas 27\%}} - P_{\text{Bawah 27\%}}$), menandai opsi dengan pemilih $< 5\%$ sebagai **Pengecoh Mati**, serta memberi rekomendasi otomatis (`Dipertahankan`, `Direvisi`, `Dibuang`).
5. **Engine Optimasi Kecepatan Database (`Database.gs` & `StudentExamAPI.gs`)**:
   - **Execution Memoization & Zero-Open ID Lookup**: `getSpreadsheet_()` dan `getSheet_()` di-memoize dalam eksekusi yang sama, sedangkan `getActiveSpreadsheetId_()` membaca ID dari `ScriptProperties` tanpa membuka `SpreadsheetApp.openById()` saat cache HIT (memangkas ~500–1200ms per request).
   - **Per-Sheet Granular Cache Versioning (`CBT_VER_<sheet>`) + In-Memory Cache**: `CacheService` (TTL 300 detik) dan `_memSheetCache` menyimpan data per tabel. Ketika siswa melakukan auto-save ke `StudentAnswers`, **hanya cache `StudentAnswers` yang dibersihkan**, sementara cache `Settings`, `Exams`, `Questions`, `Teachers`, `Classes` tetap hangat untuk seluruh pengguna.
   - **Pre-Computed Column Indices & Composite Portal Cache**: Indeks header kolom dihitung sekali di luar loop baris; dan `getPublicPortalBundle()` meng-cache payload gabungan berdasarkan kombinasi versi 5 sheet terkait.
   - **Batch Write Operations**:
     - `upsertSettingsBatch_(pairs)` menulis seluruh pengaturan sekolah dalam 1 transaksi batch (bukan 10x baca-tulis).
     - `batchUpdateRowsByKey_('StudentAnswers', 'AnswerID', ...)` memperbarui seluruh skor butir soal saat siswa mengumpulkan ujian dalam **1 operasi baca-tulis batch** (bukan N kali loop per soal).
     - `deleteRowsWherePredicate_()` & `purgeExpiredSessions_()` membersihkan banyak baris sesi kadaluarsa sekaligus dalam 1 transaksi.
   - **Active Participant Metadata Cache**: `startOrResumeExam()` menyimpan metadata sesi peserta (`CBT_PART_<participantId>`) ke `CacheService` sehingga `saveStudentAnswer()` tidak perlu membaca seluruh sheet `ExamParticipants` setiap kali siswa mengklik opsi jawaban.
   - **Health Sync Struktur Database**: `ensureDatabaseInitialized_(true)` memeriksa ke-12 sheet, melengkapi kolom baru ke ujung kanan baris header tanpa merusak data lama, dan membersihkan sesi kadaluarsa.

---

## 🚀 7. Cara Push Otomatis & Kontrol Deployment (`clasp` & GitHub)

Proyek ini sudah dikonfigurasi penuh untuk pengembangan lokal di PC (VS Code / editor lain), sinkronisasi otomatis ke Google Apps Script menggunakan **`@google/clasp`**, serta pencadangan & *version control* otomatis ke **GitHub**.

### A. Prasyarat & Konfigurasi Awal

1. **Aktifkan Google Apps Script API**: Buka https://script.google.com/home/usersettings dan ubah **Google Apps Script API** menjadi **ON**.
2. **Instalasi Node.js & Clasp**: Pastikan Node.js terpasang (`package.json` sudah menyertakan `"@google/clasp": "^3.4.1"`).
3. **Login Akun Google Pemilik Script**:
   ```cmd
   npx --yes @google/clasp login
   ```
4. **File Pengikat Proyek (`.clasp.json` di root folder)**:
   ```json
   {
     "scriptId": "1emSAq7XLapsq5k3CAbY_1gbe-oZvwTohAAWToRtM-61KHflBOgZgWOb1",
     "rootDir": "src"
   }
   ```
   - `scriptId`: ID proyek Apps Script tujuan.
   - `rootDir`: `"src"` — memastikan **hanya** file di dalam folder `src/` yang diunggah ke Apps Script (dokumentasi, screenshot, dan `package.json` tidak ikut terunggah).

### B. Skrip Otomatisasi & Kontrol (`package.json` & `push-apps-script.bat`)

Seluruh perintah kontrol tersedia di `package.json`:

| Perintah | Fungsi |
| :--- | :--- |
| `npm run status` | Memeriksa daftar file di `src/` yang akan disinkronkan dan memverifikasi tidak ada file diabaikan |
| `npm run push` | Menjalankan `npx --yes @google/clasp push --force` untuk menimpa seluruh kode di Apps Script dengan versi lokal terbaru |
| `npm run watch` | Mode otomatis (*file watcher*): setiap kali Anda menekan `Ctrl+S` pada file di `src/`, `clasp` otomatis melakukan push ke cloud |
| `npm run deployments` | Menampilkan semua ID deployment yang aktif beserta nomor versinya (`@HEAD`, `@1`, `@4`, dst.) |
| `npm run deploy:prod` | Memperbarui **Deployment ID produksi yang sama** dengan versi kode terbaru sehingga **URL Web App (`/exec`) tidak pernah berubah** |
| `npm run open` | Membuka editor Google Apps Script proyek di browser |
| `npm run git:status` | Memeriksa status perubahan file lokal terhadap repositori Git |
| `npm run git:push` | Melakukan `git add -A`, commit perubahan, dan push ke branch `main` di GitHub |
| `npm run push:all` | Perintah terpadu: push ke Apps Script (`clasp`), perbarui Deployment ID produksi, lalu push ke GitHub |

Untuk pengguna Windows yang ingin push cepat dengan klik ganda, tersedia file **`push-apps-script.bat`** yang otomatis memeriksa status login `clasp`, mengecek status file, menjalankan `clasp push --force`, lalu langsung melakukan `git add -A`, `git commit`, dan `git push origin main` ke GitHub.

### C. Kontrol Deployment Produksi (Mengupdate Web Tanpa Mengganti URL)

Kesalahan umum saat deploy Apps Script adalah membuat deployment baru setiap kali ada perubahan, yang menyebabkan URL `/exec` berubah terus dan tautan siswa rusak. Gunakan kontrol berikut:

1. **Cek Deployment ID Produksi**:
   ```cmd
   cmd /c "npx --yes @google/clasp deployments"
   ```
   Output contoh:
   ```text
   - AKfycby... @HEAD
   - AKfycbymC1EYXJziICcZQZ7wGn7eds2ieAA-J21OjpEeo8zbz0naC-6mLtSPP9sv6Mk3q-2s @4 - CBT_Pro_v2.2.0_Final
   ```
   - `@HEAD` adalah URL *test deployment* (`/dev`, hanya untuk developer).
   - `@4` adalah **Deployment Produksi** (`/exec`, diakses siswa & guru).

2. **Push Kode Terbaru lalu Perbarui Deployment ID yang Sama**:
   ```cmd
   cmd /c "npx --yes @google/clasp push --force"
   cmd /c "npx --yes @google/clasp deploy -i AKfycbymC1EYXJziICcZQZ7wGn7eds2ieAA-J21OjpEeo8zbz0naC-6mLtSPP9sv6Mk3q-2s -d \"CBT_Pro_v2.4.0\""
   ```
   Flag `-i <DEPLOYMENT_ID>` membuat Google Apps Script otomatis menciptakan versi baru (misal `@6`) **di dalam Deployment ID yang sama**, sehingga URL publik `/exec` tetap sama!

### D. Kontrol Kualitas Sebelum Push & Penanganan Masalah Windows

1. **Validasi Sintaks Lokal Sebelum Push**:
   Jalankan pemeriksaan Node.js pada seluruh file `.gs` serta skrip klien di `AppJS.html` & `AppExamJS.html` (dengan mengganti tag scriptlet sementara) menggunakan `new Function(code)` untuk mendeteksi typo/tanda kurung sebelum dikirim ke cloud.
2. **Kendala ExecutionPolicy PowerShell di Windows**:
   Jika PowerShell memblokir `npm.ps1` / `npx.ps1` (*running scripts is disabled*), jalankan selalu melalui `cmd /c`:
   ```cmd
   cmd /c "npx --yes @google/clasp push --force"
   ```
3. **Hindari UTF-8 BOM (`0xFEFF`)**:
   Jangan pernah memodifikasi file `.gs` atau `.html` dengan `Set-Content` PowerShell karena akan menyisipkan *Byte Order Mark* (BOM) yang membuat compiler Apps Script gagal mem-parsing kode. Gunakan editor UTF-8 tanpa BOM atau Node.js `fs.writeFileSync(..., 'utf8')`.

### E. Sinkronisasi & Auto-Push ke GitHub

Agar seluruh kode sumber (`src/`), dokumentasi (`Teknik pembuatan.md`), serta skrip konfigurasi tetap aman dan memiliki riwayat perubahan terpusat, proyek ini dihubungkan langsung ke repositori GitHub:

- **Remote URL (`origin`)**: `https://github.com/01dell18-gif/App-CBT-Pro-Apps-Script.git`
- **Branch Utama**: `main`
- **Aturan Keamanan (`.gitignore`)**: File kredensial lokal (`.clasprc.json`, `.env`, `.env.*`), folder `node_modules/`, serta file log/sistem (`*.log`, `.DS_Store`, `Thumbs.db`) wajib diabaikan agar token login tidak pernah ikut terunggah ke GitHub.

Alur kerja **Dual-Push** standar setelah selesai mengubah kode:
```cmd
cmd /c "npx --yes @google/clasp push --force"
cmd /c "npx --yes @google/clasp deploy -i AKfycbymC1EYXJziICcZQZ7wGn7eds2ieAA-J21OjpEeo8zbz0naC-6mLtSPP9sv6Mk3q-2s -d \"CBT_Pro_Update\""
cmd /c "git add -A && git commit -m \"Deskripsi update\" && git push origin main"
```
Atau cukup jalankan `cmd /c "npm run push:all"` (atau klik ganda `push-apps-script.bat`).

---

## 📋 8. Blueprint Adopsi Teknik Ini untuk Proyek Web Baru

Jika Anda ingin mengadopsi pola **True Multi-Page Standalone HTML + Clasp Auto-Push** untuk membangun sistem web Apps Script lain (PPDB, E-Rapor, Kasir, Absensi, Perpustakaan, dsb.), ikuti langkah standar ini:

1. **Siapkan Struktur Dasar**:
   - Inisialisasi `.clasp.json` (`"rootDir": "src"`), `package.json` (`@google/clasp`), dan `src/appsscript.json` (`V8` & `webapp`).
   - Buat `src/Database.gs` dengan objek `SCHEMA_DEF` untuk auto-create sheet & header kolom otomatis, serta `PropertiesService` agar ID Spreadsheet dapat diganti dari UI.
2. **Bangun Mesin Router & Scriptlet di `src/Code.gs`**:
   - Definisikan `ROUTE_MAP` yang memetakan setiap `?page=nama-menu` ke nama file HTML standalone beserta `{ file, title, group, role }`.
   - Implementasikan `doGet(e)` agar merender `HtmlService.createTemplateFromFile(route.file)` dan menyuntikkan `currentPage`, `activeGroup`, `pageTitle`, `appUrl`, dan `branding`.
   - Implementasikan `include(filename, data)` agar seluruh partial mendapat konteks halaman aktif yang sama.
3. **Pecah Komponen Bersama vs Halaman Menu**:
   - **Komponen Partial**: `HeadAssets.html`, `StyleCSS.html`, `Sidebar.html` (memakai `<a href="<?= appUrl ?>?page=..." target="_top">`), `Header.html`, `CommonOverlays.html` (memuat overlay, modal, auth guard, & bootstrap variabel JS), dan `AppJS.html`.
   - **Halaman Standalone**: Setiap halaman/menu dibuat sebagai 1 file `.html` penuh (`<!DOCTYPE html> ... </html>`) yang meng-`include` komponen bersama dan hanya menulis HTML konten menunya sendiri.
4. **Terapkan Pola Navigasi Aman Iframe**:
   - Gunakan `<a href="<?= appUrl ?>?page=..." target="_top">` untuk semua klik tombol/menu.
   - Gunakan fungsi `navigateTo(page, params)` dengan fallback modal `<a target="_top">` untuk pengalihan setelah proses async RPC.
   - Terapkan pengecekan null (`if (!el) return;`) di seluruh fungsi JS yang memanipulasi DOM halaman tertentu.
5. **Cara Menambah Menu Baru di Masa Depan (Hanya 3 Langkah)**:
   - **Langkah 1**: Buat file `src/MenuBaru.html` lengkap (`<!DOCTYPE html>...`) dengan struktur wrapper layout + `include()` komponen bersama.
   - **Langkah 2**: Daftarkan `'menu-baru': { file: 'MenuBaru', title: 'Judul Menu', group: 'master', role: 'GURU' }` di `ROUTE_MAP` pada `src/Code.gs`.
   - **Langkah 3**: Tambahkan `<a href="<?= appUrl ?>?page=menu-baru" target="_top" ...>` di `src/Sidebar.html`, lalu jalankan `npm run push && npm run deploy:prod`.
