/**
 * QuestionWordAPI.gs
 * Bank Soal, Editor Butir Soal (PG, PGK, Menjodohkan, Benar/Salah),
 * Upload Media ke Drive, Generator Template Word (.docx), dan Parser Impor Word (.docx).
 */

function saveQuestionBank(token, payload) {
  var session = requireRole_(token, ['GURU']);
  var p = payload || {};
  var title = String(p.BankTitle || '').trim();
  var subjectId = String(p.SubjectID || '').trim();
  var classLevel = String(p.ClassLevel || '').trim();
  var topic = String(p.Topic || '').trim();
  if (!title || !subjectId || !classLevel || !topic) {
    return { success: false, message: 'Judul Bank Soal, Mapel, Tingkat Kelas, dan Topik wajib diisi.' };
  }

  var row = {
    BankID: p.BankID || generateId_('BNK'),
    BankTitle: title,
    SubjectID: subjectId,
    ClassLevel: classLevel,
    TeacherID: String(p.TeacherID || session.RefID || ''),
    Topic: topic,
    LearningObjective: String(p.LearningObjective || '').trim(),
    CreatedAt: new Date().toISOString()
  };

  upsertRowObject_('QuestionBanks', 'BankID', row);
  return { success: true, message: p.BankID ? 'Bank soal berhasil diperbarui.' : 'Bank soal baru berhasil dibuat.' };
}

function deleteQuestionBank(token, bankId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('QuestionBanks', 'BankID', bankId);
  deleteRowsWhere_('Questions', 'BankID', bankId);
  return { success: true, message: 'Bank soal beserta seluruh butir soalnya berhasil dihapus.' };
}

function getQuestionsByFilter(token, filters) {
  requireRole_(token, ['GURU']);
  var f = filters || {};
  var banks = getSheetObjects_('QuestionBanks', true);
  var subjects = getSheetObjects_('Subjects', true);
  var questions = getSheetObjects_('Questions', true);

  var bankMap = {};
  for (var b = 0; b < banks.length; b++) bankMap[banks[b].BankID] = banks[b];
  var subjectMap = {};
  for (var s = 0; s < subjects.length; s++) subjectMap[subjects[s].SubjectID] = subjects[s].SubjectName;

  var topicFilter = String(f.Topic || '').trim().toLowerCase();
  var results = [];

  for (var i = 0; i < questions.length; i++) {
    var q = questions[i];
    var bank = bankMap[q.BankID] || {};
    if (f.BankID && q.BankID !== f.BankID) continue;
    if (f.SubjectID && bank.SubjectID !== f.SubjectID) continue;
    if (f.ClassLevel && String(bank.ClassLevel) !== String(f.ClassLevel)) continue;
    if (f.QuestionType && q.QuestionType !== f.QuestionType) continue;
    if (topicFilter && String(bank.Topic || '').toLowerCase().indexOf(topicFilter) === -1) continue;

    results.push({
      QuestionID: q.QuestionID,
      BankID: q.BankID,
      BankTitle: bank.BankTitle || '-',
      SubjectID: bank.SubjectID || '',
      SubjectName: subjectMap[bank.SubjectID] || '-',
      ClassLevel: bank.ClassLevel || '-',
      Topic: bank.Topic || '-',
      QuestionType: q.QuestionType,
      Difficulty: q.Difficulty || 'Sedang',
      Weight: Number(q.Weight) || 1,
      ScoringMode: q.ScoringMode || 'PARTIAL',
      QuestionText: q.QuestionText,
      QuestionImageURL: normalizeDriveImageUrl_(q.QuestionImageURL),
      AnswerKey: q.AnswerKey,
      Discussion: q.Discussion,
      Options: safeJsonParse_(q.OptionsJSON, [])
    });
  }

  return { success: true, questions: results };
}

function saveQuestionItem(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  if (!p.BankID || !p.QuestionText) {
    return { success: false, message: 'Bank Soal dan teks pertanyaan wajib diisi.' };
  }

  var qType = String(p.QuestionType || 'PG').toUpperCase();
  var qImgUrl = normalizeDriveImageUrl_(p.QuestionImageURL || '');
  if (p.questionImageBase64) {
    qImgUrl = uploadBase64ToDrive_(p.questionImageBase64, p.questionImageMime || 'image/png', 'soal_' + Date.now() + '.png');
  }

  var rawOpts = Array.isArray(p.Options) ? p.Options : [];
  var cleanedOpts = [];
  var answerKeys = [];

  for (var i = 0; i < rawOpts.length; i++) {
    var o = rawOpts[i];
    var label = String(o.OptionLabel || String.fromCharCode(65 + i)).trim();
    var optImg = normalizeDriveImageUrl_(o.OptionImageURL || '');
    if (o.imageBase64) {
      optImg = uploadBase64ToDrive_(o.imageBase64, o.imageMime || 'image/png', 'opsi_' + Date.now() + '_' + i + '.png');
    }
    var isCorrect = Boolean(o.IsCorrect);
    var pairText = String(o.PairText || '').trim();

    if (qType === 'PG' || qType === 'PGK') {
      if (isCorrect) answerKeys.push(label);
    } else if (qType === 'MENJODOHKAN') {
      answerKeys.push(label + ':' + pairText);
    } else if (qType === 'BENAR_SALAH') {
      var bsVal = String(o.PairText || (isCorrect ? 'BENAR' : 'SALAH')).toUpperCase();
      pairText = (bsVal === 'SALAH') ? 'SALAH' : 'BENAR';
      isCorrect = (pairText === 'BENAR');
      answerKeys.push(label + ':' + pairText);
    }

    cleanedOpts.push({
      OptionLabel: label,
      OptionText: String(o.OptionText || '').trim(),
      OptionImageURL: optImg,
      PairText: pairText,
      IsCorrect: isCorrect
    });
  }

  var answerKeyStr = qType === 'PG'
    ? (answerKeys[0] || '')
    : (qType === 'PGK' ? answerKeys.join(',') : answerKeys.join('; '));

  if (!answerKeyStr) {
    return { success: false, message: 'Harap tentukan kunci jawaban yang benar.' };
  }

  var row = {
    QuestionID: p.QuestionID || generateId_('QST'),
    BankID: p.BankID,
    QuestionType: qType,
    Difficulty: p.Difficulty || 'Sedang',
    Weight: Number(p.Weight) || 1,
    ScoringMode: qType === 'PGK' ? (p.ScoringMode || 'PARTIAL') : 'FULL',
    QuestionText: String(p.QuestionText),
    QuestionImageURL: qImgUrl,
    AnswerKey: answerKeyStr,
    Discussion: String(p.Discussion || ''),
    OptionsJSON: JSON.stringify(cleanedOpts),
    CreatedAt: new Date().toISOString()
  };

  upsertRowObject_('Questions', 'QuestionID', row);
  return { success: true, message: p.QuestionID ? 'Butir soal berhasil diperbarui.' : 'Butir soal baru berhasil disimpan.' };
}

function deleteQuestionItem(token, questionId) {
  requireRole_(token, ['GURU']);
  deleteRowsWhere_('Questions', 'QuestionID', questionId);
  return { success: true, message: 'Butir soal berhasil dihapus.' };
}

function moveQuestionToBank(token, questionId, targetBankId) {
  requireRole_(token, ['GURU']);
  if (!questionId || !targetBankId) {
    return { success: false, message: 'Soal dan Bank Soal tujuan harus dipilih.' };
  }
  updateRowFieldsWhere_('Questions', 'QuestionID', questionId, { BankID: targetBankId });
  return { success: true, message: 'Soal berhasil dipindahkan ke Bank Soal tujuan.' };
}

/* =========================================================
 * GENERATOR TEMPLATE WORD (.DOCX) & PARSER IMPOR WORD
 * ========================================================= */

function xmlEscape_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateOfficialWordTemplate(token) {
  requireRole_(token, ['GURU']);

  var lines = [
    'TEMPLATE RESMI IMPOR SOAL CBT PRO (.DOCX)',
    'Panduan Singkat:',
    '- Gunakan tag [SOAL] ... [/SOAL] untuk setiap butir soal.',
    '- JENIS yang didukung: PG, PGK, MENJODOHKAN, BENAR_SALAH.',
    '- Gambar yang disisipkan di antara PERTANYAAN: dan OPSI: otomatis menjadi gambar soal.',
    '- Gambar yang disisipkan pada baris A./B./1. otomatis menjadi gambar opsi.',
    '',
    '[SOAL]',
    'JENIS: PG',
    'BOBOT: 1',
    'KESULITAN: Mudah',
    'PERTANYAAN: Ibu kota negara Indonesia yang baru bernama?',
    'A. Bandung',
    'B. Nusantara',
    'C. Surabaya',
    'D. Medan',
    'KUNCI: B',
    'PEMBAHASAN: Nusantara ditetapkan sebagai Ibu Kota Nusantara (IKN).',
    '[/SOAL]',
    '',
    '[SOAL]',
    'JENIS: PGK',
    'BOBOT: 2',
    'KESULITAN: Sedang',
    'PERTANYAAN: Manakah di bawah ini yang merupakan bilangan prima?',
    'A. 2',
    'B. 4',
    'C. 5',
    'D. 9',
    'KUNCI: A,C',
    'PEMBAHASAN: Bilangan prima hanya habis dibagi 1 dan dirinya sendiri (2 dan 5).',
    '[/SOAL]',
    '',
    '[SOAL]',
    'JENIS: MENJODOHKAN',
    'BOBOT: 2',
    'KESULITAN: Sedang',
    'PERTANYAAN: Jodohkan perangkat keras berikut dengan fungsinya:',
    '1. Monitor => Menampilkan output visual',
    '2. Keyboard => Perangkat input ketikan',
    '3. Printer => Mencetak dokumen ke kertas',
    'KUNCI: 1:Menampilkan output visual; 2:Perangkat input ketikan; 3:Mencetak dokumen ke kertas',
    '[/SOAL]',
    '',
    '[SOAL]',
    'JENIS: BENAR_SALAH',
    'BOBOT: 1',
    'KESULITAN: Mudah',
    'PERTANYAAN: Tentukan kebenaran pernyataan tentang HTML berikut:',
    '1. Tag <b> digunakan untuk menebalkan teks => BENAR',
    '2. CSS adalah singkatan dari Computer Style System => SALAH',
    'KUNCI: 1:BENAR; 2:SALAH',
    '[/SOAL]'
  ];

  var paragraphsXml = lines.map(function (ln) {
    return '<w:p><w:r><w:t xml:space="preserve">' + xmlEscape_(ln) + '</w:t></w:r></w:p>';
  }).join('');

  var contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  var relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  var documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' + paragraphsXml + '<w:sectPr/></w:body></w:document>';

  var blobs = [
    Utilities.newBlob(contentTypesXml, 'application/xml', '[Content_Types].xml'),
    Utilities.newBlob(relsXml, 'application/xml', '_rels/.rels'),
    Utilities.newBlob(documentXml, 'application/xml', 'word/document.xml')
  ];

  var zipBlob = Utilities.zip(blobs, 'Template_Soal_CBT_Pro.docx');
  var base64Docx = Utilities.base64Encode(zipBlob.getBytes());

  return {
    success: true,
    base64Docx: base64Docx,
    fileName: 'Template_Soal_CBT_Pro.docx'
  };
}

function parseWordDocumentForPreview(token, payload) {
  requireRole_(token, ['GURU']);
  var p = payload || {};
  if (!p.base64Data) {
    return { success: false, message: 'File Word (.docx) kosong atau tidak terbaca.' };
  }

  var rawBase64 = String(p.base64Data);
  if (rawBase64.indexOf(',') !== -1) rawBase64 = rawBase64.split(',')[1];

  var zipBytes = Utilities.base64Decode(rawBase64);
  var zipBlob = Utilities.newBlob(zipBytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', p.fileName || 'import.docx');
  var entries = Utilities.unzip(zipBlob);

  var docXmlStr = '';
  var relsXmlStr = '';
  var mediaBlobs = {};

  for (var i = 0; i < entries.length; i++) {
    var name = entries[i].getName();
    if (name === 'word/document.xml') {
      docXmlStr = entries[i].getDataAsString('UTF-8');
    } else if (name === 'word/_rels/document.xml.rels') {
      relsXmlStr = entries[i].getDataAsString('UTF-8');
    } else if (name.indexOf('word/media/') === 0) {
      mediaBlobs[name] = entries[i];
    }
  }

  if (!docXmlStr) {
    return { success: false, message: 'Format .docx tidak valid (word/document.xml tidak ditemukan).' };
  }

  // Petakan Relationship ID -> target path media
  var relTargetMap = {};
  if (relsXmlStr) {
    try {
      var relDoc = XmlService.parse(relsXmlStr);
      var relChildren = relDoc.getRootElement().getChildren();
      for (var r = 0; r < relChildren.length; r++) {
        var idAttr = relChildren[r].getAttribute('Id');
        var targetAttr = relChildren[r].getAttribute('Target');
        if (idAttr && targetAttr) {
          var tVal = targetAttr.getValue();
          if (tVal.indexOf('media/') === 0) tVal = 'word/' + tVal;
          relTargetMap[idAttr.getValue()] = tVal;
        }
      }
    } catch (e) {}
  }

  var uploadedImageCache = {};
  function resolveMediaUrl(rId) {
    if (!rId || !relTargetMap[rId]) return '';
    if (uploadedImageCache[rId]) return uploadedImageCache[rId];
    var mediaPath = relTargetMap[rId];
    var blob = mediaBlobs[mediaPath];
    if (!blob) return '';
    var b64 = Utilities.base64Encode(blob.getBytes());
    var url = uploadBase64ToDrive_(b64, blob.getContentType() || 'image/png', 'word_img_' + Date.now() + '_' + rId + '.png');
    uploadedImageCache[rId] = url;
    return url;
  }

  // Ekstrak paragraf beserta referensi gambar di dalamnya
  var doc = XmlService.parse(docXmlStr);
  var body = doc.getRootElement().getChild('body', doc.getRootElement().getNamespace());
  var paragraphs = [];
  if (body) {
    var bodyKids = body.getChildren();
    for (var k = 0; k < bodyKids.length; k++) {
      if (bodyKids[k].getName() === 'p') {
        var text = extractParagraphText_(bodyKids[k]).trim();
        var rIds = extractParagraphImageRelIds_(bodyKids[k]);
        var imgUrl = rIds.length > 0 ? resolveMediaUrl(rIds[0]) : '';
        if (text || imgUrl) {
          paragraphs.push({ text: text, imageUrl: imgUrl });
        }
      }
    }
  }

  // Kelompokkan berdasarkan blok [SOAL] ... [/SOAL]
  var blocks = [];
  var currentBlock = null;
  for (var pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    var line = paragraphs[pIdx].text;
    if (/^\[SOAL\]/i.test(line)) {
      currentBlock = [];
      continue;
    }
    if (/^\[\/SOAL\]/i.test(line)) {
      if (currentBlock) blocks.push(currentBlock);
      currentBlock = null;
      continue;
    }
    if (currentBlock !== null) {
      currentBlock.push(paragraphs[pIdx]);
    }
  }
  if (currentBlock && currentBlock.length > 0) blocks.push(currentBlock);

  var parsedQuestions = blocks.map(function (blk, idx) {
    return parseSingleWordBlock_(blk, idx + 1);
  });

  return {
    success: true,
    message: 'Berhasil membaca ' + parsedQuestions.length + ' blok soal dari dokumen Word.',
    totalRead: parsedQuestions.length,
    questions: parsedQuestions
  };
}

function extractParagraphText_(el) {
  var out = '';
  var children = el.getChildren();
  for (var i = 0; i < children.length; i++) {
    var ch = children[i];
    var name = ch.getName();
    if (name === 't') {
      out += ch.getText();
    } else if (name === 'br') {
      out += '\n';
    } else if (name === 'tab') {
      out += ' ';
    } else {
      out += extractParagraphText_(ch);
    }
  }
  return out;
}

function extractParagraphImageRelIds_(el) {
  var ids = [];
  var attrs = el.getAttributes();
  for (var a = 0; a < attrs.length; a++) {
    if (attrs[a].getName() === 'embed' || attrs[a].getName() === 'id') {
      var val = attrs[a].getValue();
      if (val && val.indexOf('rId') === 0) ids.push(val);
    }
  }
  var children = el.getChildren();
  for (var i = 0; i < children.length; i++) {
    var sub = extractParagraphImageRelIds_(children[i]);
    for (var j = 0; j < sub.length; j++) ids.push(sub[j]);
  }
  return ids;
}

function parseSingleWordBlock_(lines, num) {
  var q = {
    Number: num,
    QuestionType: 'PG',
    Weight: 1,
    Difficulty: 'Sedang',
    ScoringMode: 'PARTIAL',
    QuestionText: '',
    QuestionImageURL: '',
    AnswerKeyRaw: '',
    Discussion: '',
    Options: [],
    isValid: true,
    errors: []
  };

  var section = '';
  for (var i = 0; i < lines.length; i++) {
    var t = lines[i].text;
    var img = lines[i].imageUrl;

    if (/^JENIS\s*:/i.test(t)) {
      q.QuestionType = t.split(':').slice(1).join(':').trim().toUpperCase();
      section = 'META';
    } else if (/^BOBOT\s*:/i.test(t)) {
      q.Weight = parseFloat(t.split(':').slice(1).join(':').trim()) || 1;
      section = 'META';
    } else if (/^KESULITAN\s*:/i.test(t)) {
      q.Difficulty = t.split(':').slice(1).join(':').trim() || 'Sedang';
      section = 'META';
    } else if (/^PERTANYAAN\s*:/i.test(t)) {
      q.QuestionText = t.replace(/^PERTANYAAN\s*:/i, '').trim();
      if (img) q.QuestionImageURL = img;
      section = 'QUESTION';
    } else if (/^KUNCI\s*:/i.test(t)) {
      q.AnswerKeyRaw = t.replace(/^KUNCI\s*:/i, '').trim();
      section = 'KEY';
    } else if (/^PEMBAHASAN\s*:/i.test(t)) {
      q.Discussion = t.replace(/^PEMBAHASAN\s*:/i, '').trim();
      section = 'DISC';
    } else if (/^([A-Z])[\.\)]\s*(.+)$/i.test(t) && (q.QuestionType === 'PG' || q.QuestionType === 'PGK')) {
      var mOpt = t.match(/^([A-Z])[\.\)]\s*(.+)$/i);
      q.Options.push({
        OptionLabel: mOpt[1].toUpperCase(),
        OptionText: mOpt[2].trim(),
        OptionImageURL: img || '',
        PairText: '',
        IsCorrect: false
      });
      section = 'OPTION';
    } else if (/^(\d+)[\.\:]\s*(.+?)\s*=>\s*(.+)$/i.test(t) && (q.QuestionType === 'MENJODOHKAN' || q.QuestionType === 'BENAR_SALAH')) {
      var mPair = t.match(/^(\d+)[\.\:]\s*(.+?)\s*=>\s*(.+)$/i);
      var rightVal = mPair[3].trim();
      q.Options.push({
        OptionLabel: mPair[1],
        OptionText: mPair[2].trim(),
        OptionImageURL: img || '',
        PairText: q.QuestionType === 'BENAR_SALAH' ? rightVal.toUpperCase() : rightVal,
        IsCorrect: q.QuestionType === 'BENAR_SALAH' ? (rightVal.toUpperCase() === 'BENAR') : true
      });
      section = 'OPTION';
    } else {
      if (section === 'QUESTION') {
        if (t) q.QuestionText += (q.QuestionText ? '<br>' : '') + t;
        if (img && !q.QuestionImageURL) q.QuestionImageURL = img;
      } else if (section === 'OPTION' && q.Options.length > 0 && img) {
        q.Options[q.Options.length - 1].OptionImageURL = img;
      } else if (section === 'DISC' && t) {
        q.Discussion += (q.Discussion ? '<br>' : '') + t;
      }
    }
  }

  // Terapkan kunci jawaban pada Options & validasi
  var keyParts = q.AnswerKeyRaw.split(/[,;]/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
  if (q.QuestionType === 'PG' || q.QuestionType === 'PGK') {
    for (var j = 0; j < q.Options.length; j++) {
      q.Options[j].IsCorrect = keyParts.indexOf(q.Options[j].OptionLabel.toUpperCase()) !== -1;
    }
  }

  if (!q.QuestionText) q.errors.push('Teks pertanyaan kosong.');
  if (q.Options.length < 2) q.errors.push('Minimal harus terdapat 2 opsi / pernyataan.');
  if (!q.AnswerKeyRaw && q.QuestionType !== 'MENJODOHKAN' && q.QuestionType !== 'BENAR_SALAH') {
    q.errors.push('Kunci jawaban belum diisi.');
  }
  if (['PG', 'PGK', 'MENJODOHKAN', 'BENAR_SALAH'].indexOf(q.QuestionType) === -1) {
    q.errors.push('Jenis soal tidak dikenali: ' + q.QuestionType);
  }
  q.isValid = q.errors.length === 0;
  return q;
}

function commitWordImportQuestions(token, bankId, validQuestions) {
  requireRole_(token, ['GURU']);
  if (!bankId) return { success: false, message: 'Bank Soal tujuan wajib dipilih.' };
  if (!Array.isArray(validQuestions) || validQuestions.length === 0) {
    return { success: false, message: 'Tidak ada soal valid untuk disimpan.' };
  }

  var rows = [];
  var now = new Date().toISOString();
  for (var i = 0; i < validQuestions.length; i++) {
    var q = validQuestions[i];
    var qType = String(q.QuestionType || 'PG').toUpperCase();
    var answerKey = q.AnswerKeyRaw;
    if ((qType === 'MENJODOHKAN' || qType === 'BENAR_SALAH') && !answerKey && Array.isArray(q.Options)) {
      answerKey = q.Options.map(function (o) { return o.OptionLabel + ':' + o.PairText; }).join('; ');
    }
    rows.push({
      QuestionID: generateId_('QST'),
      BankID: bankId,
      QuestionType: qType,
      Difficulty: q.Difficulty || 'Sedang',
      Weight: Number(q.Weight) || 1,
      ScoringMode: qType === 'PGK' ? 'PARTIAL' : 'FULL',
      QuestionText: q.QuestionText,
      QuestionImageURL: normalizeDriveImageUrl_(q.QuestionImageURL || ''),
      AnswerKey: answerKey,
      Discussion: q.Discussion || '',
      OptionsJSON: JSON.stringify(q.Options || []),
      CreatedAt: now
    });
  }

  appendRowsBatch_('Questions', rows);
  return { success: true, message: rows.length + ' butir soal berhasil diimpor ke Bank Soal.' };
}
