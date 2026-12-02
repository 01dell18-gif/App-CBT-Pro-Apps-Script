/**
 * ExamAnalysisAPI.gs
 * Manajemen Jadwal Ujian, Laporan Hasil Ujian, Analisis Butir Soal (P, D 27%, Pengecoh),
 * Rekap Per Mapel, Rincian Jawaban Peserta, dan Monitoring & Pelanggaran.
 */

function getExamSelectedQuestionIds(token, examId) {
  requireRole_(token, ['GURU']);
  var exams = getSheetObjects_('Exams', true);
  for (var i = 0; i < exams.length; i++) {
    if (exams[i].ExamID === examId) {
      return {
        success: true,
        questionIds: safeJsonParse_(exams[i].SelectedQuestionIDs, [])
      };
    }
  }
  return { success: true, questionIds: [] };
}

function saveExam(token, payload) {
  var session = requireRole_(token, ['GURU']);
  var p = payload || {};
  if (!p.ExamTitle || !p.SubjectID || !p.BankID || !p.ExamDate || !p.StartTime || !p.EndTime) {
    return { success: false, message: 'Nama Ujian, Mapel, Bank Soal, Tanggal, dan Jam Pelaksanaan wajib diisi.' };
  }
  var classIds = Array.isArray(p.ClassIDs) ? p.ClassIDs : [];
  if (classIds.length === 0) {
    return { success: false, message: 'Pilih minimal satu kelas peserta ujian.' };
  }

  var selMethod = String(p.SelectionMethod || 'RANDOM').toUpperCase();
  var selectedIds = Array.isArray(p.SelectedQuestionIDs) ? p.SelectedQuestionIDs : [];
  var bankQuestions = getSheetObjects_('Questions', true).filter(function (q) {
    return q.BankID === p.BankID;
  });

  if (bankQuestions.length === 0) {
    return { success: false, message: 'Bank soal terpilih belum memiliki butir soal.' };
  }

  var qCount = Number(p.QuestionCount) || bankQuestions.length;
  if (selMethod === 'MANUAL') {
    if (selectedIds.length === 0) {
      return { success: false, message: 'Pilih minimal 1 butir soal untuk mode Pemilihan Manual.' };
    }
    qCount = selectedIds.length;
  } else {
    if (qCount > bankQuestions.length) qCount = bankQuestions.length;
  }

  var row = {
    ExamID: p.ExamID || generateId_('EXM'),
    ExamTitle: String(p.ExamTitle).trim(),
    SubjectID: p.SubjectID,
    BankID: p.BankID,
    TeacherID: session.RefID || '',
    ClassIDs: classIds.join(','),
    ExamDate: String(p.ExamDate).trim(),
    StartTime: String(p.StartTime).trim(),
    EndTime: String(p.EndTime).trim(),
    DurationMinutes: Math.max(5, Number(p.DurationMinutes) || 60),
    SelectionMethod: selMethod,
    QuestionCount: qCount,
    SelectedQuestionIDs: JSON.stringify(selectedIds),
    Token: String(p.Token || '').trim().toUpperCase(),
    MaxAttempts: Math.max(1, Number(p.MaxAttempts) || 1),
    KKM: Number(p.KKM) || 75,
    RandomizeQuestions: Boolean(p.RandomizeQuestions),
    RandomizeOptions: Boolean(p.RandomizeOptions),
    ShowScore: Boolean(p.ShowScore),
    ShowDiscussion: Boolean(p.ShowDiscussion),
    Status: p.Status || 'Draft',
    CreatedAt: new Date().toISOString()
  };

  upsertRowObject_('Exams', 'ExamID', row);
  return { success: true, message: p.ExamID ? 'Jadwal ujian berhasil diperbarui.' : 'Jadwal ujian baru berhasil dibuat.' };
}

function deleteExam(token, examId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('Exams', 'ExamID', examId);
  return { success: true, message: 'Jadwal ujian berhasil dihapus.' };
}

function calculateExamItemAnalysis(token, examId) {
  requireRole_(token, ['GURU']);
  if (!examId) return { success: false, message: 'Pilih ujian terlebih dahulu.' };

  var exams = getSheetObjects_('Exams', true);
  var exam = null;
  for (var e = 0; e < exams.length; e++) {
    if (exams[e].ExamID === examId) {
      exam = exams[e];
      break;
    }
  }
  if (!exam) return { success: false, message: 'Ujian tidak ditemukan.' };

  var subjects = getSheetObjects_('Subjects', true);
  var subjectName = '-';
  for (var sb = 0; sb < subjects.length; sb++) {
    if (subjects[sb].SubjectID === exam.SubjectID) {
      subjectName = subjects[sb].SubjectName;
      break;
    }
  }

  var students = getSheetObjects_('Students', true);
  var studentMap = {};
  for (var st = 0; st < students.length; st++) studentMap[students[st].StudentID] = students[st];

  var classes = getSheetObjects_('Classes', true);
  var classMap = {};
  for (var cl = 0; cl < classes.length; cl++) classMap[classes[cl].ClassID] = classes[cl].ClassName;

  var participants = getSheetObjects_('ExamParticipants', true).filter(function (p) {
    return p.ExamID === examId && p.Status === 'SUBMITTED';
  });

  var participantResults = participants.map(function (p) {
    var stu = studentMap[p.StudentID] || {};
    return {
      ParticipantID: p.ParticipantID,
      StudentID: p.StudentID,
      NIS: stu.NIS || '-',
      FullName: stu.FullName || '-',
      ClassName: classMap[stu.ClassID] || '-',
      CorrectCount: Number(p.CorrectCount) || 0,
      WrongCount: Number(p.WrongCount) || 0,
      UnansweredCount: Number(p.UnansweredCount) || 0,
      TotalScoreObtained: Number(p.TotalScoreObtained) || 0,
      TotalMaxScore: Number(p.TotalMaxScore) || 0,
      FinalGrade: Number(p.FinalGrade) || 0,
      IsPassed: parseBool_(p.IsPassed),
      SubmitTime: p.SubmitTime,
      QuestionOrderSnapshot: safeJsonParse_(p.QuestionOrderSnapshot, [])
    };
  });

  participantResults.sort(function (a, b) { return b.FinalGrade - a.FinalGrade; });
  for (var r = 0; r < participantResults.length; r++) {
    participantResults[r].Rank = r + 1;
  }

  // Ringkasan Nilai
  var totalP = participantResults.length;
  var sumGrade = 0;
  var highest = totalP > 0 ? participantResults[0].FinalGrade : 0;
  var lowest = totalP > 0 ? participantResults[totalP - 1].FinalGrade : 0;
  var passedCount = 0;
  var dist = { '0-49': 0, '50-69': 0, '70-84': 0, '85-100': 0 };

  for (var i = 0; i < totalP; i++) {
    var g = participantResults[i].FinalGrade;
    sumGrade += g;
    if (participantResults[i].IsPassed) passedCount++;
    if (g < 50) dist['0-49']++;
    else if (g < 70) dist['50-69']++;
    else if (g < 85) dist['70-84']++;
    else dist['85-100']++;
  }

  var failedCount = totalP - passedCount;
  var avgGrade = totalP > 0 ? Math.round((sumGrade / totalP) * 100) / 100 : 0;
  var passPct = totalP > 0 ? Math.round((passedCount / totalP) * 1000) / 10 : 0;

  // Soal yang terlibat dalam ujian
  var allQuestions = getSheetObjects_('Questions', true);
  var qMap = {};
  var bankQuestions = [];
  for (var q = 0; q < allQuestions.length; q++) {
    qMap[allQuestions[q].QuestionID] = allQuestions[q];
    if (allQuestions[q].BankID === exam.BankID) bankQuestions.push(allQuestions[q]);
  }

  var usedQIds = [];
  var usedQSet = {};
  for (var pr = 0; pr < participantResults.length; pr++) {
    var ord = participantResults[pr].QuestionOrderSnapshot;
    for (var k = 0; k < ord.length; k++) {
      if (!usedQSet[ord[k]]) {
        usedQSet[ord[k]] = true;
        usedQIds.push(ord[k]);
      }
    }
  }
  if (usedQIds.length === 0) {
    var sel = safeJsonParse_(exam.SelectedQuestionIDs, []);
    usedQIds = sel.length > 0 ? sel : bankQuestions.map(function (bq) { return bq.QuestionID; });
  }

  // Indeks jawaban per peserta -> soal
  var allAnswers = getSheetObjects_('StudentAnswers', true);
  var pIdSet = {};
  for (var pidx = 0; pidx < participantResults.length; pidx++) pIdSet[participantResults[pidx].ParticipantID] = true;

  var ansLookup = {};
  for (var a = 0; a < allAnswers.length; a++) {
    var sa = allAnswers[a];
    if (!pIdSet[sa.ParticipantID]) continue;
    ansLookup[sa.ParticipantID + '_' + sa.QuestionID] = sa;
  }

  // Kelompok Atas & Bawah 27%
  var groupSize = totalP >= 4 ? Math.max(1, Math.round(totalP * 0.27)) : Math.max(1, Math.floor(totalP / 2));
  var upperIds = participantResults.slice(0, groupSize).map(function (x) { return x.ParticipantID; });
  var lowerIds = participantResults.slice(Math.max(0, totalP - groupSize)).map(function (x) { return x.ParticipantID; });

  var retainedCount = 0;
  var revisedCount = 0;
  var discardedCount = 0;
  var diffDist = { Mudah: 0, Sedang: 0, Sukar: 0 };
  var items = [];

  for (var qi = 0; qi < usedQIds.length; qi++) {
    var qObj = qMap[usedQIds[qi]];
    if (!qObj) continue;

    var weight = Number(qObj.Weight) || 1;
    var opts = safeJsonParse_(qObj.OptionsJSON, []);
    var optCounts = {};
    for (var oc = 0; oc < opts.length; oc++) optCounts[opts[oc].OptionLabel] = 0;

    var totalSeen = 0;
    var fullCorrect = 0;

    for (var pi = 0; pi < participantResults.length; pi++) {
      var partId = participantResults[pi].ParticipantID;
      var rec = ansLookup[partId + '_' + qObj.QuestionID];
      var stuOrder = participantResults[pi].QuestionOrderSnapshot;
      if (stuOrder.length > 0 && stuOrder.indexOf(qObj.QuestionID) === -1) continue;

      totalSeen++;
      if (rec) {
        var scoreGot = Number(rec.ScoreObtained) || 0;
        if (scoreGot >= weight - 0.0001) fullCorrect++;
        var parsedAns = safeJsonParse_(rec.AnswerJSON, null);
        if (qObj.QuestionType === 'PG' && typeof parsedAns === 'string' && optCounts[parsedAns] !== undefined) {
          optCounts[parsedAns]++;
        } else if (qObj.QuestionType === 'PGK' && Array.isArray(parsedAns)) {
          for (var pa = 0; pa < parsedAns.length; pa++) {
            if (optCounts[parsedAns[pa]] !== undefined) optCounts[parsedAns[pa]]++;
          }
        }
      }
    }

    var pIndex = totalSeen > 0 ? Math.round((fullCorrect / totalSeen) * 100) / 100 : 0;
    var diffLabel = pIndex > 0.70 ? 'Mudah' : (pIndex >= 0.30 ? 'Sedang' : 'Sukar');
    diffDist[diffLabel]++;

    // Daya Pembeda D = (BA - BB) / JA
    var ba = 0;
    var bb = 0;
    for (var u = 0; u < upperIds.length; u++) {
      var uRec = ansLookup[upperIds[u] + '_' + qObj.QuestionID];
      if (uRec && (Number(uRec.ScoreObtained) || 0) >= weight - 0.0001) ba++;
    }
    for (var l = 0; l < lowerIds.length; l++) {
      var lRec = ansLookup[lowerIds[l] + '_' + qObj.QuestionID];
      if (lRec && (Number(lRec.ScoreObtained) || 0) >= weight - 0.0001) bb++;
    }
    var dIndex = (totalP >= 2 && groupSize > 0) ? Math.round(((ba - bb) / groupSize) * 100) / 100 : 0;

    var optionStats = [];
    var deadDistractors = [];
    if (qObj.QuestionType === 'PG' || qObj.QuestionType === 'PGK') {
      for (var os = 0; os < opts.length; os++) {
        var lbl = opts[os].OptionLabel;
        var cnt = optCounts[lbl] || 0;
        var pct = totalSeen > 0 ? Math.round((cnt / totalSeen) * 1000) / 10 : 0;
        var isKey = Boolean(opts[os].IsCorrect);
        var isDead = !isKey && totalSeen > 0 && cnt === 0;
        if (isDead) deadDistractors.push(lbl);
        optionStats.push({ label: lbl, count: cnt, pct: pct, isKey: isKey, isDeadDistractor: isDead });
      }
    }

    var recommendation = 'Direvisi';
    var notes = [];
    if (totalP < 2) {
      recommendation = 'Direvisi';
      revisedCount++;
      notes.push('Minimal 2 peserta selesai untuk menghitung daya pembeda valid.');
    } else if (dIndex < 0) {
      recommendation = 'Dibuang';
      discardedCount++;
      notes.push('Daya pembeda negatif (kelompok bawah lebih banyak benar).');
    } else if (dIndex >= 0.20 && pIndex >= 0.15 && pIndex <= 0.85) {
      recommendation = 'Dipertahankan';
      retainedCount++;
      notes.push('Kualitas butir soal baik (D >= 0.20, tingkat kesukaran proporsional).');
    } else {
      recommendation = 'Direvisi';
      revisedCount++;
      if (dIndex < 0.20) notes.push('Daya pembeda rendah (D < 0.20).');
      if (pIndex > 0.85) notes.push('Soal terlalu mudah (P > 0.85).');
      if (pIndex < 0.15) notes.push('Soal terlalu sukar (P < 0.15).');
    }
    if (deadDistractors.length > 0) {
      notes.push('Pengecoh Mati pada opsi: ' + deadDistractors.join(', ') + '.');
    }

    items.push({
      Number: items.length + 1,
      QuestionID: qObj.QuestionID,
      QuestionType: qObj.QuestionType,
      QuestionText: qObj.QuestionText,
      AnswerKey: qObj.AnswerKey,
      Weight: weight,
      CorrectCount: fullCorrect,
      TotalParticipants: totalSeen,
      DifficultyIndex: pIndex,
      DifficultyLabel: diffLabel,
      DiscriminationIndex: dIndex,
      OptionStats: optionStats,
      Recommendation: recommendation,
      Notes: notes.join(' ')
    });
  }

  return {
    success: true,
    exam: {
      ExamID: exam.ExamID,
      ExamTitle: exam.ExamTitle,
      SubjectName: subjectName,
      ExamDate: exam.ExamDate,
      KKM: Number(exam.KKM) || 75
    },
    summaryStats: {
      totalParticipants: totalP,
      averageGrade: avgGrade,
      highestGrade: highest,
      lowestGrade: lowest,
      passedCount: passedCount,
      failedCount: failedCount,
      passPercentage: passPct,
      retainedCount: retainedCount,
      revisedCount: revisedCount,
      discardedCount: discardedCount,
      upperLowerGroupSize: groupSize,
      gradeDistribution: dist,
      difficultyDistribution: diffDist
    },
    participantResults: participantResults,
    items: items
  };
}

function getAnalysisBySubject(token, subjectId) {
  requireRole_(token, ['GURU']);
  var exams = getSheetObjects_('Exams', true).filter(function (ex) {
    return !subjectId || ex.SubjectID === subjectId;
  });
  var subjects = getSheetObjects_('Subjects', true);
  var subMap = {};
  for (var s = 0; s < subjects.length; s++) subMap[subjects[s].SubjectID] = subjects[s].SubjectName;

  var participants = getSheetObjects_('ExamParticipants', true);
  var summary = exams.map(function (ex) {
    var parts = participants.filter(function (p) { return p.ExamID === ex.ExamID && p.Status === 'SUBMITTED'; });
    var total = parts.length;
    var sum = 0;
    var passed = 0;
    for (var i = 0; i < total; i++) {
      sum += Number(parts[i].FinalGrade) || 0;
      if (parseBool_(parts[i].IsPassed)) passed++;
    }
    return {
      ExamID: ex.ExamID,
      ExamTitle: ex.ExamTitle,
      SubjectName: subMap[ex.SubjectID] || '-',
      ExamDate: ex.ExamDate,
      ParticipantCount: total,
      AverageGrade: total > 0 ? Math.round((sum / total) * 100) / 100 : 0,
      PassPercentage: total > 0 ? Math.round((passed / total) * 1000) / 10 : 0
    };
  });

  return { success: true, examsSummary: summary };
}

function getParticipantResultDetail(token, participantId) {
  var session = requireRole_(token, ['GURU', 'SISWA']);
  var participants = getSheetObjects_('ExamParticipants', true);
  var pObj = null;
  for (var i = 0; i < participants.length; i++) {
    if (participants[i].ParticipantID === participantId) {
      pObj = participants[i];
      break;
    }
  }
  if (!pObj) return { success: false, message: 'Data pengerjaan peserta tidak ditemukan.' };

  if (session.Role === 'SISWA' && pObj.StudentID !== session.RefID) {
    return { success: false, message: 'Anda tidak berhak melihat rincian peserta lain.' };
  }

  var exams = getSheetObjects_('Exams', true);
  var exam = null;
  for (var e = 0; e < exams.length; e++) {
    if (exams[e].ExamID === pObj.ExamID) { exam = exams[e]; break; }
  }
  if (!exam) return { success: false, message: 'Jadwal ujian tidak ditemukan.' };

  if (session.Role === 'SISWA' && (!parseBool_(exam.ShowScore) || !parseBool_(exam.ShowDiscussion))) {
    return { success: false, message: 'Pembahasan soal belum dipublikasikan oleh guru.' };
  }

  var questions = getSheetObjects_('Questions', true);
  var qMap = {};
  for (var q = 0; q < questions.length; q++) qMap[questions[q].QuestionID] = questions[q];

  var answers = getSheetObjects_('StudentAnswers', true).filter(function (a) {
    return a.ParticipantID === participantId;
  });
  var ansMap = {};
  for (var a = 0; a < answers.length; a++) ansMap[answers[a].QuestionID] = answers[a];

  var qOrder = safeJsonParse_(pObj.QuestionOrderSnapshot, []);
  var details = [];
  for (var idx = 0; idx < qOrder.length; idx++) {
    var qItem = qMap[qOrder[idx]];
    if (!qItem) continue;
    var stuAns = ansMap[qItem.QuestionID];
    var parsedAns = stuAns ? safeJsonParse_(stuAns.AnswerJSON, '') : '';
    var ansDisplay = formatStudentAnswerForDisplay_(qItem.QuestionType, parsedAns);

    details.push({
      Number: idx + 1,
      QuestionType: qItem.QuestionType,
      QuestionText: qItem.QuestionText,
      QuestionImageURL: normalizeDriveImageUrl_(qItem.QuestionImageURL),
      StudentAnswer: ansDisplay,
      AnswerKey: qItem.AnswerKey,
      ScoreObtained: stuAns ? (Number(stuAns.ScoreObtained) || 0) : 0,
      MaxScore: Number(qItem.Weight) || 1,
      Discussion: qItem.Discussion || '-'
    });
  }

  var students = getSheetObjects_('Students', true);
  var stuName = '-';
  var stuNis = '-';
  for (var st = 0; st < students.length; st++) {
    if (students[st].StudentID === pObj.StudentID) {
      stuName = students[st].FullName;
      stuNis = students[st].NIS;
      break;
    }
  }

  return {
    success: true,
    exam: { ExamTitle: exam.ExamTitle, KKM: Number(exam.KKM) || 75 },
    summary: {
      FullName: stuName,
      NIS: stuNis,
      FinalGrade: Number(pObj.FinalGrade) || 0,
      IsPassed: parseBool_(pObj.IsPassed),
      CorrectCount: Number(pObj.CorrectCount) || 0,
      WrongCount: Number(pObj.WrongCount) || 0,
      UnansweredCount: Number(pObj.UnansweredCount) || 0
    },
    details: details
  };
}

function formatStudentAnswerForDisplay_(qType, val) {
  if (val === null || val === undefined || val === '') return '(Kosong)';
  if (Array.isArray(val)) return val.length > 0 ? val.join(', ') : '(Kosong)';
  if (typeof val === 'object') {
    var parts = [];
    for (var k in val) {
      if (Object.prototype.hasOwnProperty.call(val, k)) {
        parts.push(k + ':' + (val[k] || '-'));
      }
    }
    return parts.length > 0 ? parts.join('; ') : '(Kosong)';
  }
  return String(val);
}

function getExamMonitoringData(token, examId) {
  requireRole_(token, ['GURU']);
  var exams = getSheetObjects_('Exams', true);
  var examMap = {};
  for (var e = 0; e < exams.length; e++) examMap[exams[e].ExamID] = exams[e];

  var students = getSheetObjects_('Students', true);
  var classes = getSheetObjects_('Classes', true);
  var classMap = {};
  for (var c = 0; c < classes.length; c++) classMap[classes[c].ClassID] = classes[c].ClassName;

  var participants = getSheetObjects_('ExamParticipants', true);
  var cheatLogs = getSheetObjects_('CheatLogs', true);
  var settings = getSettingsMap_(true);

  var cheatByParticipant = {};
  var cheatByStudent = {};
  for (var l = 0; l < cheatLogs.length; l++) {
    var log = cheatLogs[l];
    if (examId && log.ExamID !== examId) continue;
    var item = {
      ViolationType: log.ViolationType,
      Count: Number(log.Count) || 1,
      Timestamp: formatIsoInSchoolTz_(log.Timestamp, settings.TIMEZONE)
    };
    if (!cheatByParticipant[log.ParticipantID]) cheatByParticipant[log.ParticipantID] = [];
    cheatByParticipant[log.ParticipantID].push(item);
    if (!cheatByStudent[log.StudentID]) cheatByStudent[log.StudentID] = [];
    cheatByStudent[log.StudentID].push(item);
  }

  var partByStudentExam = {};
  for (var p = 0; p < participants.length; p++) {
    var part = participants[p];
    if (examId && part.ExamID !== examId) continue;
    partByStudentExam[part.StudentID] = part;
  }

  var targetExam = examId ? examMap[examId] : null;
  var targetClassIds = targetExam && targetExam.ClassIDs ? String(targetExam.ClassIDs).split(',') : null;

  var monitoring = [];
  for (var s = 0; s < students.length; s++) {
    var stu = students[s];
    if (targetClassIds && targetClassIds.indexOf(stu.ClassID) === -1) continue;
    var stuPart = partByStudentExam[stu.StudentID];
    var logs = stuPart ? (cheatByParticipant[stuPart.ParticipantID] || []) : (cheatByStudent[stu.StudentID] || []);
    var lastTime = logs.length > 0 ? logs[logs.length - 1].Timestamp : '-';
    var examTitle = stuPart && examMap[stuPart.ExamID]
      ? examMap[stuPart.ExamID].ExamTitle
      : (targetExam ? targetExam.ExamTitle : '-');

    monitoring.push({
      StudentID: stu.StudentID,
      NIS: stu.NIS,
      StudentName: stu.FullName,
      ClassName: classMap[stu.ClassID] || '-',
      ExamTitle: examTitle,
      Status: stuPart ? stuPart.Status : 'BELUM_MULAI',
      IsLoggedIn: parseBool_(stu.IsLoggedIn),
      CheatCount: stuPart ? (Number(stuPart.CheatCount) || logs.length) : logs.length,
      LastCheatTime: lastTime,
      CheatDetails: logs
    });
  }

  return { success: true, monitoring: monitoring };
}
