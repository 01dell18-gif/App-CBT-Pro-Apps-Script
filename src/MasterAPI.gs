/**
 * MasterAPI.gs
 * Endpoint Backend untuk Dashboard Guru/Admin, Identitas Sekolah,
 * Portabilitas Database, Data Guru, Mata Pelajaran, Kelas, Siswa & Impor Excel.
 */

function mapTeachersPublic_(teachersRaw) {
  return teachersRaw.map(function (t) {
    return {
      TeacherID: t.TeacherID,
      NIP: t.NIP,
      FullName: t.FullName,
      Username: t.Username,
      Phone: t.Phone,
      SubjectIDs: t.SubjectIDs ? String(t.SubjectIDs).split(',').filter(Boolean) : []
    };
  });
}

function buildClassMap_(classesRaw) {
  var map = {};
  for (var i = 0; i < classesRaw.length; i++) map[classesRaw[i].ClassID] = classesRaw[i];
  return map;
}

function buildSubjectMap_(subjectsRaw) {
  var map = {};
  for (var i = 0; i < subjectsRaw.length; i++) map[subjectsRaw[i].SubjectID] = subjectsRaw[i].SubjectName;
  return map;
}

function mapStudentsEnriched_(studentsRaw, classMap) {
  return studentsRaw.map(function (s) {
    var cls = classMap[s.ClassID];
    return {
      StudentID: s.StudentID,
      NIS: s.NIS,
      NISN: s.NISN,
      FullName: s.FullName,
      ClassID: s.ClassID,
      ClassName: cls ? cls.ClassName : '-',
      Username: s.Username || s.NIS,
      IsLoggedIn: parseBool_(s.IsLoggedIn),
      LastLoginAt: s.LastLoginAt
    };
  });
}

function mapClassesEnriched_(classesRaw, studentsRaw) {
  var counts = {};
  for (var s = 0; s < studentsRaw.length; s++) {
    var cid = studentsRaw[s].ClassID;
    counts[cid] = (counts[cid] || 0) + 1;
  }
  return classesRaw.map(function (cls) {
    return {
      ClassID: cls.ClassID,
      ClassName: cls.ClassName,
      GradeLevel: cls.GradeLevel,
      StudentCount: counts[cls.ClassID] || 0
    };
  });
}

function mapBanksEnriched_(banksRaw, subjectMap, teacherMap, questionsRaw) {
  var qCountByBank = {};
  for (var q = 0; q < questionsRaw.length; q++) {
    var bid = questionsRaw[q].BankID;
    qCountByBank[bid] = (qCountByBank[bid] || 0) + 1;
  }
  return banksRaw.map(function (b) {
    return {
      BankID: b.BankID,
      BankTitle: b.BankTitle,
      SubjectID: b.SubjectID,
      SubjectName: subjectMap[b.SubjectID] || '-',
      ClassLevel: b.ClassLevel,
      TeacherID: b.TeacherID,
      TeacherName: teacherMap[b.TeacherID] || '-',
      Topic: b.Topic,
      LearningObjective: b.LearningObjective,
      QuestionCount: qCountByBank[b.BankID] || 0
    };
  });
}

function mapExamsEnriched_(examsRaw, subjectMap, classMap, participantsRaw) {
  var finishedCountByExam = {};
  if (participantsRaw) {
    for (var p = 0; p < participantsRaw.length; p++) {
      if (participantsRaw[p].Status === 'SUBMITTED') {
        var eid = participantsRaw[p].ExamID;
        finishedCountByExam[eid] = (finishedCountByExam[eid] || 0) + 1;
      }
    }
  }
  return examsRaw.map(function (ex) {
    var clsIds = ex.ClassIDs ? String(ex.ClassIDs).split(',').filter(Boolean) : [];
    var clsNames = clsIds.map(function (cid) {
      return classMap && classMap[cid] ? classMap[cid].ClassName : cid;
    });
    var selIds = safeJsonParse_(ex.SelectedQuestionIDs, []);
    var totalQuestions = (ex.SelectionMethod === 'MANUAL' && selIds.length > 0)
      ? selIds.length
      : (Number(ex.QuestionCount) || 0);

    return {
      ExamID: ex.ExamID,
      ExamTitle: ex.ExamTitle,
      SubjectID: ex.SubjectID,
      SubjectName: subjectMap[ex.SubjectID] || '-',
      BankID: ex.BankID,
      TeacherID: ex.TeacherID,
      ClassIDs: clsIds,
      ClassNames: clsNames,
      ExamDate: ex.ExamDate,
      StartTime: ex.StartTime,
      EndTime: ex.EndTime,
      DurationMinutes: Number(ex.DurationMinutes) || 60,
      SelectionMethod: ex.SelectionMethod || 'RANDOM',
      QuestionCount: totalQuestions,
      Token: ex.Token || '',
      MaxAttempts: Number(ex.MaxAttempts) || 1,
      KKM: Number(ex.KKM) || 75,
      RandomizeQuestions: parseBool_(ex.RandomizeQuestions),
      RandomizeOptions: parseBool_(ex.RandomizeOptions),
      ShowScore: parseBool_(ex.ShowScore),
      ShowDiscussion: parseBool_(ex.ShowDiscussion),
      Status: ex.Status || 'Draft',
      FinishedCount: finishedCountByExam[ex.ExamID] || 0
    };
  });
}

/**
 * Endpoint Fleksibel Page-Scoped (MPA Fast Loader):
 * Hanya membaca sheet yang dibutuhkan oleh halaman aktif dari cache granular.
 */
function getTeacherPageData(token, page, params) {
  var session = requireRole_(token, ['GURU']);
  ensureDatabaseInitialized_();
  var pageKey = String(page || 'dashboard').toLowerCase().trim();
  var p = params || {};
  var settings = getSettingsMap_(true);
  var res = {
    success: true,
    page: pageKey,
    session: session,
    settings: settings
  };

  if (pageKey === 'pengaturan') {
    return res;
  }

  if (pageKey === 'dashboard') {
    var dExamsRaw = getSheetObjects_('Exams', true);
    var dSubjects = getSheetObjects_('Subjects', true);
    var dStudents = getSheetObjects_('Students', true);
    var dTeachers = getSheetObjects_('Teachers', true);
    var dBanks = getSheetObjects_('QuestionBanks', true);
    var dQuestions = getSheetObjects_('Questions', true);
    var dParticipants = getSheetObjects_('ExamParticipants', true);
    var dSubMap = buildSubjectMap_(dSubjects);
    var dExams = mapExamsEnriched_(dExamsRaw, dSubMap, null, dParticipants);
    var activeCount = 0;
    for (var i = 0; i < dExams.length; i++) {
      if (dExams[i].Status === 'Aktif') activeCount++;
    }
    res.exams = dExams;
    res.stats = {
      totalStudents: dStudents.length,
      totalTeachers: dTeachers.length,
      totalBanks: dBanks.length,
      totalQuestions: dQuestions.length,
      activeExams: activeCount
    };
    return res;
  }

  if (pageKey === 'guru') {
    res.teachers = mapTeachersPublic_(getSheetObjects_('Teachers', true));
    res.subjects = getSheetObjects_('Subjects', true);
    return res;
  }

  if (pageKey === 'mapel') {
    res.subjects = getSheetObjects_('Subjects', true);
    return res;
  }

  if (pageKey === 'kelas') {
    res.classes = mapClassesEnriched_(getSheetObjects_('Classes', true), getSheetObjects_('Students', true));
    return res;
  }

  if (pageKey === 'siswa') {
    var stClasses = getSheetObjects_('Classes', true);
    var stStudents = getSheetObjects_('Students', true);
    res.classes = stClasses;
    res.students = mapStudentsEnriched_(stStudents, buildClassMap_(stClasses));
    return res;
  }

  if (pageKey === 'bank-soal') {
    var bRaw = getSheetObjects_('QuestionBanks', true);
    var bSubjs = getSheetObjects_('Subjects', true);
    var bTchs = mapTeachersPublic_(getSheetObjects_('Teachers', true));
    var bQs = getSheetObjects_('Questions', true);
    var bTchMap = {};
    for (var t = 0; t < bTchs.length; t++) bTchMap[bTchs[t].TeacherID] = bTchs[t].FullName;
    res.subjects = bSubjs;
    res.teachers = bTchs;
    res.banks = mapBanksEnriched_(bRaw, buildSubjectMap_(bSubjs), bTchMap, bQs);
    return res;
  }

  if (pageKey === 'soal') {
    var qBanks = getSheetObjects_('QuestionBanks', true);
    var qSubjs = getSheetObjects_('Subjects', true);
    res.subjects = qSubjs;
    res.banks = mapBanksEnriched_(qBanks, buildSubjectMap_(qSubjs), {}, []);
    var qFilters = p.bankId ? { BankID: p.bankId } : {};
    var qRes = getQuestionsByFilter(token, qFilters);
    res.questions = (qRes && qRes.questions) || [];
    return res;
  }

  if (pageKey === 'impor-word') {
    var wBanks = getSheetObjects_('QuestionBanks', true);
    var wSubjs = getSheetObjects_('Subjects', true);
    res.banks = mapBanksEnriched_(wBanks, buildSubjectMap_(wSubjs), {}, []);
    return res;
  }

  if (pageKey === 'ujian') {
    var uSubjs = getSheetObjects_('Subjects', true);
    var uClasses = getSheetObjects_('Classes', true);
    var uBanksRaw = getSheetObjects_('QuestionBanks', true);
    var uQs = getSheetObjects_('Questions', true);
    var uExamsRaw = getSheetObjects_('Exams', true);
    var uSubMap = buildSubjectMap_(uSubjs);
    res.subjects = uSubjs;
    res.classes = uClasses;
    res.banks = mapBanksEnriched_(uBanksRaw, uSubMap, {}, uQs);
    res.exams = mapExamsEnriched_(uExamsRaw, uSubMap, buildClassMap_(uClasses), null);
    return res;
  }

  if (pageKey === 'hasil') {
    var rSubjs = getSheetObjects_('Subjects', true);
    res.exams = mapExamsEnriched_(getSheetObjects_('Exams', true), buildSubjectMap_(rSubjs), null, null);
    return res;
  }

  if (pageKey === 'analisis') {
    var aSubjs = getSheetObjects_('Subjects', true);
    res.subjects = aSubjs;
    res.exams = mapExamsEnriched_(getSheetObjects_('Exams', true), buildSubjectMap_(aSubjs), null, null);
    if (p.examId) {
      res.initialAnalysis = calculateExamItemAnalysis(token, p.examId);
    }
    return res;
  }

  if (pageKey === 'monitoring') {
    var mSubjs = getSheetObjects_('Subjects', true);
    res.exams = mapExamsEnriched_(getSheetObjects_('Exams', true), buildSubjectMap_(mSubjs), null, null);
    var mon = getExamMonitoringData(token, '');
    res.monitoring = (mon && mon.monitoring) || [];
    return res;
  }

  if (pageKey === 'cetak') {
    var cClasses = getSheetObjects_('Classes', true);
    var cSubjs = getSheetObjects_('Subjects', true);
    var cStudents = getSheetObjects_('Students', true);
    var cExamsRaw = getSheetObjects_('Exams', true);
    var cClassMap = buildClassMap_(cClasses);
    res.classes = cClasses;
    res.students = mapStudentsEnriched_(cStudents, cClassMap);
    res.exams = mapExamsEnriched_(cExamsRaw, buildSubjectMap_(cSubjs), cClassMap, null);
    return res;
  }

  return getTeacherDashboardBundle(token);
}

function getTeacherDashboardBundle(token) {
  var session = requireRole_(token, ['GURU']);
  ensureDatabaseInitialized_();

  var settings = getSettingsMap_(true);
  var teachers = mapTeachersPublic_(getSheetObjects_('Teachers', true));
  var subjects = getSheetObjects_('Subjects', true);
  var classes = getSheetObjects_('Classes', true);
  var studentsRaw = getSheetObjects_('Students', true);
  var banksRaw = getSheetObjects_('QuestionBanks', true);
  var questions = getSheetObjects_('Questions', true);
  var examsRaw = getSheetObjects_('Exams', true);
  var participants = getSheetObjects_('ExamParticipants', true);

  var classMap = buildClassMap_(classes);
  var subjectMap = buildSubjectMap_(subjects);
  var teacherMap = {};
  for (var tc = 0; tc < teachers.length; tc++) teacherMap[teachers[tc].TeacherID] = teachers[tc].FullName;

  var students = mapStudentsEnriched_(studentsRaw, classMap);
  var enrichedClasses = mapClassesEnriched_(classes, studentsRaw);
  var banks = mapBanksEnriched_(banksRaw, subjectMap, teacherMap, questions);
  var exams = mapExamsEnriched_(examsRaw, subjectMap, classMap, participants);

  var activeExamCount = 0;
  for (var e = 0; e < exams.length; e++) {
    if (exams[e].Status === 'Aktif') activeExamCount++;
  }

  return {
    success: true,
    session: session,
    settings: settings,
    teachers: teachers,
    students: students,
    classes: enrichedClasses,
    subjects: subjects,
    banks: banks,
    exams: exams,
    stats: {
      totalStudents: students.length,
      totalTeachers: teachers.length,
      totalBanks: banks.length,
      totalQuestions: questions.length,
      activeExams: activeExamCount
    }
  };
}

function saveSchoolSettings(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  var current = getSettingsMap_(false);

  // Logo: unggahan baru -> Drive; atau link/ID Drive yang diketik; kosong -> pertahankan nilai lama.
  var logoUrl = String(p.SCHOOL_LOGO || '').trim();
  if (p.logoBase64) {
    logoUrl = uploadBase64ToDrive_(p.logoBase64, p.logoMimeType || 'image/png', 'school_logo_' + Date.now() + '.png');
  } else if (logoUrl) {
    if (/^[-\w]{25,}$/.test(logoUrl)) {
      logoUrl = 'https://drive.google.com/thumbnail?id=' + logoUrl + '&sz=w1000';
    }
    logoUrl = normalizeDriveImageUrl_(logoUrl);
  } else {
    logoUrl = current.SCHOOL_LOGO_RAW || '';
  }

  // Folder Drive: kosong -> pertahankan nilai lama di database.
  var driveFolderId = extractGoogleId_(p.DRIVE_FOLDER_ID || '') || extractGoogleId_(current.DRIVE_FOLDER_ID || '');
  if (driveFolderId) {
    try {
      DriveApp.getFolderById(driveFolderId).getName();
    } catch (errFolder) {
      return { success: false, message: 'Folder Google Drive tidak ditemukan / tidak dapat diakses oleh akun pemilik script. Periksa kembali ID/link folder.' };
    }
  }

  // Spreadsheet database: hanya diganti jika berbeda & dapat dibuka.
  var newSsId = extractGoogleId_(p.SPREADSHEET_ID || '');
  if (newSsId && newSsId !== current.SPREADSHEET_ID) {
    try {
      SpreadsheetApp.openById(newSsId).getName();
    } catch (errSs) {
      return { success: false, message: 'Spreadsheet database tidak dapat dibuka. Pastikan ID/link benar dan akun pemilik script memiliki akses edit.' };
    }
    var props = PropertiesService.getScriptProperties();
    props.setProperty('DB_SPREADSHEET_ID', newSsId);
    props.deleteProperty('CUSTOM_SPREADSHEET_ID');
    resetExecutionDbCache_();
    clearAppCache_();
    ensureDatabaseInitialized_(true);
  }

  var pairs = {
    SCHOOL_NAME: String(p.SCHOOL_NAME || current.SCHOOL_NAME || 'CBT Pro').trim(),
    ACADEMIC_YEAR: String(p.ACADEMIC_YEAR || current.ACADEMIC_YEAR).trim(),
    SEMESTER: String(p.SEMESTER || current.SEMESTER).trim(),
    TIMEZONE: String(p.TIMEZONE || current.TIMEZONE).trim(),
    PRINCIPAL_NAME: String(p.PRINCIPAL_NAME || current.PRINCIPAL_NAME).trim(),
    PRINCIPAL_NIP: String(p.PRINCIPAL_NIP || '-').trim(),
    SCHOOL_LOGO: logoUrl,
    SCHOOL_ADDRESS: String(p.SCHOOL_ADDRESS || '-').trim(),
    DRIVE_FOLDER_ID: driveFolderId,
    SPREADSHEET_ID: getActiveSpreadsheetId_()
  };

  upsertSettingsBatch_(pairs);

  return {
    success: true,
    message: 'Identitas sekolah & pengaturan sistem berhasil disimpan.',
    settings: getSettingsMap_(true)
  };
}

function initializeDatabaseStructure(token) {
  requireRole_(token, ['GURU']);
  var report = ensureDatabaseInitialized_(true);
  var purged = purgeExpiredSessions_();
  clearAppCache_();
  var ss = getSpreadsheet_();
  var extras = [];
  if (report.sheetsCreated > 0) extras.push(report.sheetsCreated + ' sheet dibuat');
  if (report.columnsAdded > 0) extras.push(report.columnsAdded + ' kolom disinkronkan');
  if (purged > 0) extras.push(purged + ' sesi kadaluarsa dibersihkan');
  return {
    success: true,
    report: report,
    expiredSessionsPurged: purged,
    message: 'Sinkronisasi 12 sheet pada "' + ss.getName() + '" selesai' + (extras.length ? ' (' + extras.join(', ') + ').' : ' (seluruh struktur sudah sesuai & optimal).')
  };
}

/* =========================================================
 * CRUD GURU
 * ========================================================= */

function saveTeacher(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  var fullName = String(p.FullName || '').trim();
  var username = String(p.Username || '').trim();
  if (!fullName || !username) {
    return { success: false, message: 'Nama lengkap dan username guru wajib diisi.' };
  }

  var existing = getSheetObjects_('Teachers', false);
  var isEdit = Boolean(p.TeacherID);
  var oldRow = null;
  for (var i = 0; i < existing.length; i++) {
    if (isEdit && existing[i].TeacherID === p.TeacherID) {
      oldRow = existing[i];
    } else if (String(existing[i].Username).toLowerCase() === username.toLowerCase()) {
      return { success: false, message: 'Username "' + username + '" sudah digunakan.' };
    }
  }

  var password = String(p.Password || '').trim();
  if (!password && oldRow) password = oldRow.Password;
  if (!password) password = username;

  var subjectIds = Array.isArray(p.SubjectIDs) ? p.SubjectIDs.join(',') : String(p.SubjectIDs || '');

  var row = {
    TeacherID: p.TeacherID || generateId_('TCH'),
    NIP: String(p.NIP || '-').trim(),
    FullName: fullName,
    Username: username,
    Password: password,
    Phone: String(p.Phone || '-').trim(),
    SubjectIDs: subjectIds,
    CreatedAt: oldRow ? oldRow.CreatedAt : new Date().toISOString()
  };

  upsertRowObject_('Teachers', 'TeacherID', row);
  return { success: true, message: isEdit ? 'Data guru berhasil diperbarui.' : 'Guru baru berhasil ditambahkan.' };
}

function deleteTeacher(token, teacherId) {
  var session = requireRole_(token, ['GURU']);
  var teachers = getSheetObjects_('Teachers', false);
  if (teachers.length <= 1) {
    return { success: false, message: 'Tidak dapat menghapus satu-satunya akun Guru/Admin di database.' };
  }
  if (session && session.RefID === teacherId) {
    return { success: false, message: 'Anda tidak dapat menghapus akun yang sedang digunakan untuk login.' };
  }
  deleteRowsWhere_('Teachers', 'TeacherID', teacherId);
  return { success: true, message: 'Data guru berhasil dihapus.' };
}

/* =========================================================
 * CRUD MATA PELAJARAN
 * ========================================================= */

function saveSubject(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  var code = String(p.SubjectCode || '').trim();
  var name = String(p.SubjectName || '').trim();
  if (!code || !name) {
    return { success: false, message: 'Kode dan nama mata pelajaran wajib diisi.' };
  }

  var row = {
    SubjectID: p.SubjectID || generateId_('SUB'),
    SubjectCode: code,
    SubjectName: name
  };
  upsertRowObject_('Subjects', 'SubjectID', row);
  return { success: true, message: p.SubjectID ? 'Mata pelajaran diperbarui.' : 'Mata pelajaran ditambahkan.' };
}

function deleteSubject(token, subjectId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('Subjects', 'SubjectID', subjectId);
  return { success: true, message: 'Mata pelajaran berhasil dihapus.' };
}

/* =========================================================
 * CRUD DATA KELAS
 * ========================================================= */

function saveClass(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  var name = String(p.ClassName || '').trim();
  var grade = String(p.GradeLevel || '').trim();
  if (!name || !grade) {
    return { success: false, message: 'Nama kelas dan tingkat kelas wajib diisi.' };
  }

  var row = {
    ClassID: p.ClassID || generateId_('CLS'),
    ClassName: name,
    GradeLevel: grade
  };
  upsertRowObject_('Classes', 'ClassID', row);
  return { success: true, message: p.ClassID ? 'Data kelas diperbarui.' : 'Kelas baru ditambahkan.' };
}

function deleteClass(token, classId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('Classes', 'ClassID', classId);
  return { success: true, message: 'Data kelas berhasil dihapus.' };
}

/* =========================================================
 * CRUD DATA SISWA, IMPOR EXCEL & RESET LOGIN
 * ========================================================= */

function saveStudent(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  var nis = String(p.NIS || '').trim();
  var fullName = String(p.FullName || '').trim();
  var classId = String(p.ClassID || '').trim();
  if (!nis || !fullName || !classId) {
    return { success: false, message: 'NIS, Nama Lengkap, dan Kelas siswa wajib diisi.' };
  }

  var existing = getSheetObjects_('Students', false);
  var isEdit = Boolean(p.StudentID);
  var oldRow = null;
  var username = String(p.Username || nis).trim();

  for (var i = 0; i < existing.length; i++) {
    if (isEdit && existing[i].StudentID === p.StudentID) {
      oldRow = existing[i];
    } else if (String(existing[i].NIS) === nis || String(existing[i].Username).toLowerCase() === username.toLowerCase()) {
      return { success: false, message: 'NIS atau Username siswa sudah terdaftar.' };
    }
  }

  var password = String(p.Password || '').trim();
  if (!password && oldRow) password = oldRow.Password;
  if (!password) password = nis;

  var row = {
    StudentID: p.StudentID || generateId_('STD'),
    NIS: nis,
    NISN: String(p.NISN || '').trim(),
    FullName: fullName,
    ClassID: classId,
    Username: username,
    Password: password,
    IsLoggedIn: oldRow ? parseBool_(oldRow.IsLoggedIn) : false,
    LastLoginAt: oldRow ? oldRow.LastLoginAt : ''
  };

  upsertRowObject_('Students', 'StudentID', row);
  return { success: true, message: isEdit ? 'Data siswa berhasil diperbarui.' : 'Siswa baru berhasil ditambahkan.' };
}

function deleteStudent(token, studentId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('Students', 'StudentID', studentId);
  return { success: true, message: 'Data siswa berhasil dihapus.' };
}

function importStudentsBatch(token, jsonRows) {
  requireRole_(token, ['GURU']);
  if (!Array.isArray(jsonRows) || jsonRows.length === 0) {
    return { success: false, message: 'Tidak ada baris data siswa di file Excel.' };
  }

  var classes = getSheetObjects_('Classes', false);
  var classByName = {};
  for (var c = 0; c < classes.length; c++) {
    classByName[String(classes[c].ClassName).trim().toLowerCase()] = classes[c].ClassID;
  }

  var existingStudents = getSheetObjects_('Students', false);
  var existingNis = {};
  for (var s = 0; s < existingStudents.length; s++) {
    existingNis[String(existingStudents[s].NIS).trim()] = true;
  }

  var newClasses = [];
  var newStudents = [];
  var skipped = 0;

  for (var i = 0; i < jsonRows.length; i++) {
    var r = jsonRows[i] || {};
    var nis = String(r.NIS || r.nis || '').trim();
    var nama = String(r.Nama || r['Nama Lengkap'] || r.FullName || '').trim();
    var kelas = String(r.Kelas || r.ClassName || '').trim();
    if (!nis || !nama || !kelas) {
      skipped++;
      continue;
    }
    if (existingNis[nis]) {
      skipped++;
      continue;
    }

    var clsKey = kelas.toLowerCase();
    var classId = classByName[clsKey];
    if (!classId) {
      classId = generateId_('CLS');
      var gradeMatch = kelas.match(/\d+/);
      var gradeLevel = gradeMatch ? gradeMatch[0] : '10';
      var clsObj = { ClassID: classId, ClassName: kelas, GradeLevel: gradeLevel };
      newClasses.push(clsObj);
      classByName[clsKey] = classId;
    }

    var username = String(r.Username || nis).trim();
    var password = String(r.Password || nis).trim();
    newStudents.push({
      StudentID: generateId_('STD'),
      NIS: nis,
      NISN: String(r.NISN || r.nisn || '').trim(),
      FullName: nama,
      ClassID: classId,
      Username: username,
      Password: password,
      IsLoggedIn: false,
      LastLoginAt: ''
    });
    existingNis[nis] = true;
  }

  if (newClasses.length > 0) appendRowsBatch_('Classes', newClasses);
  if (newStudents.length > 0) appendRowsBatch_('Students', newStudents);

  return {
    success: true,
    message: 'Impor selesai: ' + newStudents.length + ' siswa ditambahkan' +
      (newClasses.length > 0 ? ' (' + newClasses.length + ' kelas baru dibuat otomatis)' : '') +
      (skipped > 0 ? ', ' + skipped + ' baris dilewati/duplikat.' : '.')
  };
}

function resetStudentLogin(token, studentId) {
  requireRole_(token, ['GURU']);
  updateRowFieldsWhere_('Students', 'StudentID', studentId, { IsLoggedIn: false });
  // Hapus seluruh sesi aktif siswa dalam 1 operasi batch
  var cache = CacheService.getScriptCache();
  deleteRowsWherePredicate_('Sessions', function (rowObj) {
    var match = rowObj.RefID === studentId && rowObj.Role === 'SISWA';
    if (match && rowObj.SessionToken) {
      try { cache.remove('SESSION_' + rowObj.SessionToken); } catch (e) {}
    }
    return match;
  });
  return { success: true, message: 'Status login siswa berhasil direset. Siswa dapat login kembali.' };
}
