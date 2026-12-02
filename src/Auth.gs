/**
 * Auth.gs
 * Autentikasi Guru/Admin & Siswa, Token Sesi, Single-Login Lock Siswa,
 * dan Pengaturan Publik Halaman Login.
 */

function getPublicSettings() {
  ensureDatabaseInitialized_();
  var settings = getSettingsMap_(true);
  return {
    SCHOOL_NAME: settings.SCHOOL_NAME,
    SCHOOL_LOGO: settings.SCHOOL_LOGO || FALLBACK_LOGO_URL,
    ACADEMIC_YEAR: settings.ACADEMIC_YEAR,
    SEMESTER: settings.SEMESTER,
    TIMEZONE: settings.TIMEZONE,
    SCHOOL_ADDRESS: settings.SCHOOL_ADDRESS,
    PRINCIPAL_NAME: settings.PRINCIPAL_NAME,
    needsAdminSetup: isTeacherTableEmpty_()
  };
}

/**
 * True bila belum ada satu pun akun Guru/Admin di sheet Teachers (menggunakan cache granular).
 */
function isTeacherTableEmpty_() {
  try {
    return getSheetObjects_('Teachers', true).length === 0;
  } catch (e) {
    return false;
  }
}

/**
 * Aktivasi Admin Pertama: hanya dapat dipakai ketika sheet Teachers masih kosong.
 * Akun langsung disimpan ke database (tidak ada akun bawaan di dalam kode).
 */
function setupFirstAdmin(payload) {
  ensureDatabaseInitialized_();
  var p = payload || {};
  var fullName = String(p.FullName || '').trim();
  var username = String(p.Username || '').trim();
  var password = String(p.Password || '');
  if (!fullName || !username || password.length < 6) {
    return { success: false, message: 'Nama, username, dan password (minimal 6 karakter) wajib diisi.' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (!isTeacherTableEmpty_()) {
      return { success: false, message: 'Akun admin sudah ada di database. Silakan login menggunakan akun tersebut.' };
    }
    appendRowObject_('Teachers', {
      TeacherID: generateId_('TCH'),
      NIP: '-',
      FullName: fullName,
      Username: username,
      Password: password,
      Phone: '-',
      SubjectIDs: '',
      CreatedAt: new Date().toISOString()
    });
  } finally {
    lock.releaseLock();
  }
  clearAppCache_();
  return { success: true, message: 'Akun admin pertama berhasil dibuat di database. Silakan login.' };
}

function getPublicPortalBundle() {
  ensureDatabaseInitialized_();
  var compositeKey = 'portal_' +
    getSheetCacheVersion_('Settings') + '_' +
    getSheetCacheVersion_('Exams') + '_' +
    getSheetCacheVersion_('Subjects') + '_' +
    getSheetCacheVersion_('Classes') + '_' +
    getSheetCacheVersion_('Teachers');
  var cachedBundle = getCachedJson_(compositeKey);
  if (cachedBundle) return cachedBundle;

  var settings = getSettingsMap_(true);
  var exams = getSheetObjects_('Exams', true);
  var subjects = getSheetObjects_('Subjects', true);
  var classes = getSheetObjects_('Classes', true);

  var subMap = {};
  for (var s = 0; s < subjects.length; s++) {
    subMap[subjects[s].SubjectID] = subjects[s].SubjectName;
  }
  var classMap = {};
  for (var c = 0; c < classes.length; c++) {
    classMap[classes[c].ClassID] = classes[c].ClassName;
  }

  var publicExams = [];
  for (var i = 0; i < exams.length; i++) {
    var ex = exams[i];
    if (ex.Status === 'Draft') continue;
    var clsIds = ex.ClassIDs ? String(ex.ClassIDs).split(',').filter(Boolean) : [];
    var clsNames = clsIds.map(function (cid) { return classMap[cid] || cid; });
    var selIds = safeJsonParse_(ex.SelectedQuestionIDs, []);
    var qCount = (ex.SelectionMethod === 'MANUAL' && selIds.length > 0)
      ? selIds.length
      : (Number(ex.QuestionCount) || 0);

    publicExams.push({
      ExamID: ex.ExamID,
      ExamTitle: ex.ExamTitle,
      SubjectName: subMap[ex.SubjectID] || '-',
      ClassNames: clsNames,
      ExamDate: ex.ExamDate,
      StartTime: ex.StartTime,
      EndTime: ex.EndTime,
      DurationMinutes: Number(ex.DurationMinutes) || 60,
      QuestionCount: qCount,
      Status: ex.Status,
      Timezone: settings.TIMEZONE || 'WITA'
    });
  }

  var bundle = {
    success: true,
    settings: {
      SCHOOL_NAME: settings.SCHOOL_NAME,
      SCHOOL_LOGO: settings.SCHOOL_LOGO || FALLBACK_LOGO_URL,
      ACADEMIC_YEAR: settings.ACADEMIC_YEAR,
      SEMESTER: settings.SEMESTER,
      TIMEZONE: settings.TIMEZONE,
      SCHOOL_ADDRESS: settings.SCHOOL_ADDRESS,
      PRINCIPAL_NAME: settings.PRINCIPAL_NAME
    },
    needsAdminSetup: isTeacherTableEmpty_(),
    exams: publicExams,
    stats: {
      totalExams: publicExams.length,
      totalClasses: classes.length,
      totalSubjects: subjects.length
    }
  };
  setCachedJson_(compositeKey, bundle, 180);
  return bundle;
}

function verifyPassword_(input, stored) {
  var rawInput = String(input || '');
  var rawStored = String(stored || '');
  if (!rawStored) return false;
  if (rawStored.indexOf('sha256:') === 0) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, rawInput, Utilities.Charset.UTF_8);
    var hex = digest.map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
    return ('sha256:' + hex) === rawStored;
  }
  return rawInput === rawStored;
}

function loginUser(credentials) {
  ensureDatabaseInitialized_();
  var username = String((credentials && credentials.username) || '').trim();
  var password = String((credentials && credentials.password) || '');
  if (!username || !password) {
    return { success: false, message: 'Username/NIS dan password wajib diisi.' };
  }

  var settings = getSettingsMap_(true);
  var now = new Date();
  var expires = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000);

  // 1. Cek akun Guru / Admin
  var teachers = getSheetObjects_('Teachers', true);
  for (var i = 0; i < teachers.length; i++) {
    var t = teachers[i];
    if (String(t.Username).toLowerCase() === username.toLowerCase()) {
      if (!verifyPassword_(password, t.Password)) {
        return { success: false, message: 'Password akun Guru/Admin tidak sesuai.' };
      }
      var tToken = Utilities.getUuid();
      var tSession = {
        SessionToken: tToken,
        RefID: t.TeacherID,
        Role: 'GURU',
        FullName: t.FullName,
        Username: t.Username,
        CreatedAt: now.toISOString(),
        ExpiresAt: expires.toISOString()
      };
      appendRowObject_('Sessions', tSession);
      cacheSession_(tToken, tSession);
      return {
        success: true,
        message: 'Login berhasil sebagai Guru / Admin.',
        session: {
          token: tToken,
          Role: 'GURU',
          FullName: t.FullName,
          RefID: t.TeacherID,
          Username: t.Username
        },
        settings: settings
      };
    }
  }

  // 2. Cek akun Siswa (Username atau NIS) - cache aman karena setiap mutasi siswa invalidate 'Students'
  var students = getSheetObjects_('Students', true);
  for (var j = 0; j < students.length; j++) {
    var s = students[j];
    var matchUser = String(s.Username).toLowerCase() === username.toLowerCase() ||
      String(s.NIS).toLowerCase() === username.toLowerCase();
    if (matchUser) {
      // Password hanya dicocokkan dengan kolom Password di database (tanpa nilai cadangan dari kode).
      var expectedPass = String(s.Password || '');
      if (!expectedPass) {
        return { success: false, message: 'Password akun siswa belum diatur di database. Hubungi Admin/Proktor.' };
      }
      if (!verifyPassword_(password, expectedPass)) {
        return { success: false, message: 'Password siswa tidak sesuai.' };
      }
      if (parseBool_(s.IsLoggedIn)) {
        return {
          success: false,
          message: 'Akun Anda sedang aktif / terkunci di perangkat lain. Silakan hubungi Pengawas atau Admin untuk Reset Login.'
        };
      }

      var sToken = Utilities.getUuid();
      var sSession = {
        SessionToken: sToken,
        RefID: s.StudentID,
        Role: 'SISWA',
        FullName: s.FullName,
        Username: s.Username || s.NIS,
        CreatedAt: now.toISOString(),
        ExpiresAt: expires.toISOString()
      };
      updateRowFieldsWhere_('Students', 'StudentID', s.StudentID, {
        IsLoggedIn: true,
        LastLoginAt: now.toISOString()
      });
      appendRowObject_('Sessions', sSession);
      cacheSession_(sToken, sSession);

      return {
        success: true,
        message: 'Login berhasil. Selamat mengikuti ujian!',
        session: {
          token: sToken,
          Role: 'SISWA',
          FullName: s.FullName,
          RefID: s.StudentID,
          Username: s.Username || s.NIS
        },
        settings: settings
      };
    }
  }

  return { success: false, message: 'Username atau NIS tidak ditemukan.' };
}

function cacheSession_(token, sessionObj) {
  try {
    CacheService.getScriptCache().put('SESSION_' + token, JSON.stringify(sessionObj), 3600);
  } catch (e) {}
}

function getSessionByToken_(token) {
  if (!token) return null;
  var cache = CacheService.getScriptCache();
  var cached = cache.get('SESSION_' + token);
  var session = null;
  if (cached) {
    session = safeJsonParse_(cached, null);
  } else {
    var sessions = getSheetObjects_('Sessions', true);
    if (sessions.length > 200) {
      purgeExpiredSessions_();
      sessions = getSheetObjects_('Sessions', true);
    }
    for (var i = 0; i < sessions.length; i++) {
      if (String(sessions[i].SessionToken) === String(token)) {
        session = sessions[i];
        cacheSession_(token, session);
        break;
      }
    }
  }
  if (!session) return null;
  if (session.ExpiresAt && new Date(session.ExpiresAt).getTime() < Date.now()) {
    return null;
  }
  return session;
}

function requireRole_(token, allowedRoles) {
  var session = getSessionByToken_(token);
  if (!session) {
    throw new Error('Sesi berakhir atau tidak valid. Silakan login kembali.');
  }
  if (allowedRoles && allowedRoles.indexOf(session.Role) === -1) {
    throw new Error('Akses ditolak untuk peran Anda.');
  }
  return session;
}

function validateSessionToken(token) {
  ensureDatabaseInitialized_();
  var session = getSessionByToken_(token);
  if (!session) {
    return { success: false, message: 'Sesi tidak valid atau telah berakhir.' };
  }
  var settings = getSettingsMap_(true);
  return {
    success: true,
    session: {
      token: session.SessionToken,
      Role: session.Role,
      FullName: session.FullName,
      RefID: session.RefID,
      Username: session.Username
    },
    settings: settings
  };
}

function logoutUser(token) {
  if (!token) return { success: true };
  var session = getSessionByToken_(token);
  if (session && session.Role === 'SISWA') {
    updateRowFieldsWhere_('Students', 'StudentID', session.RefID, { IsLoggedIn: false });
  }
  try {
    CacheService.getScriptCache().remove('SESSION_' + token);
  } catch (e) {}
  deleteRowsWhere_('Sessions', 'SessionToken', token);
  return { success: true };
}
