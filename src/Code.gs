/**
 * CBT Pro - Sistem Ujian Berbasis Komputer
 * Entry Point, Router, Template Inclusion Engine & Konstanta Sistem
 *
 * CATATAN KONFIGURASI:
 * - Logo sekolah, folder Google Drive, identitas sekolah, akun guru & akun siswa
 *   TIDAK disimpan di kode. Semuanya dibaca dari Spreadsheet database
 *   (sheet "Settings", "Teachers", "Students") dan dapat diubah kapan saja
 *   melalui menu "Identitas Sekolah & Sistem".
 * - Satu-satunya pengenal yang wajib ada adalah alamat Spreadsheet database itu sendiri
 *   (karena aplikasi perlu tahu di mana database berada sebelum bisa membacanya).
 *   Nilai aktifnya disimpan di Script Properties (DB_SPREADSHEET_ID) dan dapat diganti
 *   dari menu Identitas Sekolah. BOOTSTRAP_SPREADSHEET_ID hanya dipakai sekali
 *   pada pemasangan pertama bila Script Properties masih kosong.
 */

var BOOTSTRAP_SPREADSHEET_ID = '1lLLjGVZCaKgNzbWIwcPBg8wYczjj1ILVWhsUb8CW-GU';

// Ikon netral bawaan jika logo di database kosong / gagal dimuat (bukan data sekolah).
var FALLBACK_LOGO_URL = 'https://cdn-icons-png.flaticon.com/512/3135/3135755.png';

// Versi aplikasi (sumber tunggal untuk semua badge versi di UI).
var APP_VERSION = '2.4.0';
var APP_RELEASE_DATE = 'Desember 2026';

var CACHE_TTL_SECONDS = 300;
var SESSION_TTL_HOURS = 12;

var _activePage = 'portal';
var _activeRoute = null;
var _activeParams = {};
var _activeBranding = null;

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
  'guru': { file: 'DataGuru', title: 'Data Guru Pengelola', group: 'master', role: 'GURU' },
  'mapel': { file: 'DataMapel', title: 'Mata Pelajaran', group: 'master', role: 'GURU' },
  'kelas': { file: 'DataKelas', title: 'Data Kelas', group: 'master', role: 'GURU' },
  'siswa': { file: 'DataMurid', title: 'Data Siswa & Impor', group: 'master', role: 'GURU' },
  'bank-soal': { file: 'BankSoal', title: 'Bank Soal', group: 'questions', role: 'GURU' },
  'soal': { file: 'KelolaSoal', title: 'Editor & Daftar Soal', group: 'questions', role: 'GURU' },
  'impor-word': { file: 'ImporWord', title: 'Impor Soal Word (.docx)', group: 'questions', role: 'GURU' },
  'ujian': { file: 'KelolaUjian', title: 'Manajemen Ujian', group: 'evaluation', role: 'GURU' },
  'hasil': { file: 'Laporan', title: 'Laporan Hasil Ujian', group: 'evaluation', role: 'GURU' },
  'analisis': { file: 'AnalisisSoal', title: 'Analisis Butir Soal', group: 'evaluation', role: 'GURU' },
  'monitoring': { file: 'Monitoring', title: 'Monitoring & Reset Login', group: 'evaluation', role: 'GURU' },
  'cetak': { file: 'CetakAdmin', title: 'Cetak Kartu & Daftar Hadir', group: 'evaluation', role: 'GURU' },
  'ruang-siswa': { file: 'RuangSiswa', title: 'Ruang Ujian Siswa', group: '', role: 'SISWA' },
  'runner-ujian': { file: 'RunnerUjian', title: 'Pelaksanaan Ujian CBT', group: '', role: 'SISWA' }
};

/**
 * HTTP GET handler dengan True Multi-Page Query Parameter Routing (?page=...)
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var rawPage = String(params.page || 'portal').toLowerCase().trim();
  var normalizedPage = PAGE_ALIASES[rawPage] || rawPage;
  if (!ROUTE_MAP[normalizedPage]) normalizedPage = 'portal';

  var route = ROUTE_MAP[normalizedPage];
  _activePage = normalizedPage;
  _activeRoute = route;
  _activeParams = params;

  try {
    ensureDatabaseInitialized_();
  } catch (err) {
    Logger.log('Init warning in doGet: ' + err.message);
  }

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
  template.academicSub = branding.academicSub;
  template.portalSub = branding.portalSub;
  template.schoolAddress = branding.schoolAddress;
  template.fallbackLogo = FALLBACK_LOGO_URL;

  if (_activePage === 'portal') {
    try {
      template.initialPortalData = getPublicPortalBundle();
    } catch (errPortal) {
      template.initialPortalData = null;
    }
  } else {
    template.initialPortalData = null;
  }

  return template
    .evaluate()
    .setTitle(route.title + ' - ' + branding.schoolName + ' | CBT Pro')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

/**
 * Branding (logo, nama sekolah, tahun pelajaran & alamat) dibaca dari sheet Settings
 * agar langsung tampil saat SSR (tanpa kedip teks/logo bawaan).
 */
function getActiveBranding_() {
  if (_activeBranding) return _activeBranding;
  var logo = FALLBACK_LOGO_URL;
  var name = 'CBT Pro';
  var year = '2026/2027';
  var sem = 'Ganjil';
  var addr = 'Alamat Sekolah';
  var tz = 'WITA';
  try {
    var s = getSettingsMap_(true);
    logo = s.SCHOOL_LOGO || FALLBACK_LOGO_URL;
    name = s.SCHOOL_NAME || 'CBT Pro';
    year = s.ACADEMIC_YEAR || '2026/2027';
    sem = s.SEMESTER || 'Ganjil';
    addr = s.SCHOOL_ADDRESS || 'Alamat Sekolah';
    tz = s.TIMEZONE || 'WITA';
  } catch (err) {
    Logger.log('Branding warning: ' + err.message);
  }
  _activeBranding = {
    schoolLogo: logo,
    schoolName: name,
    academicYear: year,
    semester: sem,
    academicSub: 'TP ' + year + ' • ' + sem,
    portalSub: 'Sistem Ujian Berbasis Komputer • TP ' + year + ' (' + sem + ')',
    schoolAddress: addr,
    timezone: tz
  };
  return _activeBranding;
}

/**
 * Mesin Kompilator Server-Side Template Inclusion (Scriptlet Pattern)
 * Memungkinkan pemecahan komponen UI HTML/CSS/JS tanpa duplikasi.
 */
function include(filename, data) {
  try {
    var branding = getActiveBranding_();
    var route = _activeRoute || ROUTE_MAP[_activePage] || ROUTE_MAP.portal;
    var t = HtmlService.createTemplateFromFile(filename);
    t.currentPage = _activePage;
    t.activeGroup = route.group;
    t.pageTitle = route.title;
    t.pageRole = route.role;
    t.params = _activeParams;
    t.appUrl = getAppUrl();
    t.appVersion = APP_VERSION;
    t.appReleaseDate = APP_RELEASE_DATE;
    t.schoolLogo = branding.schoolLogo;
    t.schoolName = branding.schoolName;
    t.academicSub = branding.academicSub;
    t.portalSub = branding.portalSub;
    t.schoolAddress = branding.schoolAddress;
    t.fallbackLogo = FALLBACK_LOGO_URL;
    if (data && typeof data === 'object') {
      for (var k in data) {
        if (Object.prototype.hasOwnProperty.call(data, k)) {
          t[k] = data[k];
        }
      }
    }
    return t.evaluate().getContent();
  } catch (err) {
    return '<!-- Gagal memuat komponen "' + filename + '": ' + err.message + ' -->';
  }
}

/**
 * Mendapatkan URL eksekusi Web App aktif.
 */
function getAppUrl() {
  try {
    return ScriptApp.getService().getUrl() || '';
  } catch (e) {
    return '';
  }
}

/**
 * Fungsi setup manual yang dapat dijalankan langsung dari editor Apps Script
 * untuk menyiapkan & menyinkronkan semua sheet database.
 */
function setupDatabase() {
  var ss = getSpreadsheet_();
  var report = ensureDatabaseInitialized_(true);
  var purged = purgeExpiredSessions_();
  clearAppCache_();
  return {
    success: true,
    spreadsheetName: ss.getName(),
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    report: report,
    expiredSessionsPurged: purged,
    message: 'Struktur database CBT Pro berhasil disiapkan pada Spreadsheet: ' + ss.getName()
  };
}
