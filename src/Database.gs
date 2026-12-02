/**
 * Database.gs
 * Engine Database Berkecepatan Tinggi:
 * - Execution Memoization & Zero-Open ID Lookup
 * - Per-Sheet Granular Cache Versioning + In-Memory Execution Cache
 * - Batch Read/Write Operations (Settings, StudentAnswers, Sessions)
 * - Schema Health Sync (12 Sheet) & Expired Session Auto-Purge
 * - Google Drive Storage Helper & Utilitas Waktu Sekolah (WIB/WITA/WIT)
 */

var _dbInitDoneInExecution = false;
var _cachedSpreadsheet = null;
var _cachedSheetsMap = {};
var _memSheetCache = {};

var SCHEMA_DEF = {
  Settings: ['Key', 'Value'],
  Sessions: ['SessionToken', 'RefID', 'Role', 'FullName', 'Username', 'CreatedAt', 'ExpiresAt'],
  Teachers: ['TeacherID', 'NIP', 'FullName', 'Username', 'Password', 'Phone', 'SubjectIDs', 'CreatedAt'],
  Subjects: ['SubjectID', 'SubjectCode', 'SubjectName'],
  Classes: ['ClassID', 'ClassName', 'GradeLevel'],
  Students: ['StudentID', 'NIS', 'NISN', 'FullName', 'ClassID', 'Username', 'Password', 'IsLoggedIn', 'LastLoginAt'],
  QuestionBanks: ['BankID', 'BankTitle', 'SubjectID', 'ClassLevel', 'TeacherID', 'Topic', 'LearningObjective', 'CreatedAt'],
  Questions: ['QuestionID', 'BankID', 'QuestionType', 'Difficulty', 'Weight', 'ScoringMode', 'QuestionText', 'QuestionImageURL', 'AnswerKey', 'Discussion', 'OptionsJSON', 'CreatedAt'],
  Exams: ['ExamID', 'ExamTitle', 'SubjectID', 'BankID', 'TeacherID', 'ClassIDs', 'ExamDate', 'StartTime', 'EndTime', 'DurationMinutes', 'SelectionMethod', 'QuestionCount', 'SelectedQuestionIDs', 'Token', 'MaxAttempts', 'KKM', 'RandomizeQuestions', 'RandomizeOptions', 'ShowScore', 'ShowDiscussion', 'Status', 'CreatedAt'],
  ExamParticipants: ['ParticipantID', 'ExamID', 'StudentID', 'StartTime', 'SubmitTime', 'Status', 'QuestionOrderSnapshot', 'OptionsOrderSnapshot', 'CorrectCount', 'WrongCount', 'UnansweredCount', 'TotalScoreObtained', 'TotalMaxScore', 'FinalGrade', 'IsPassed', 'CheatCount'],
  StudentAnswers: ['AnswerID', 'ParticipantID', 'QuestionID', 'AnswerJSON', 'IsDoubt', 'ScoreObtained', 'UpdatedAt'],
  CheatLogs: ['LogID', 'ExamID', 'ParticipantID', 'StudentID', 'ViolationType', 'Count', 'Timestamp']
};

/**
 * Nilai awal kunci sheet "Settings" (hanya ditulis bila kunci belum ada).
 * Logo & folder Drive sengaja kosong: diisi admin melalui menu
 * "Identitas Sekolah & Sistem" dan selanjutnya hanya dibaca dari database.
 */
var DEFAULT_SETTINGS = {
  SCHOOL_NAME: 'CBT Pro',
  ACADEMIC_YEAR: '2026/2027',
  SEMESTER: 'Ganjil',
  TIMEZONE: 'WITA',
  PRINCIPAL_NAME: 'Kepala Sekolah',
  PRINCIPAL_NIP: '-',
  SCHOOL_LOGO: '',
  SCHOOL_ADDRESS: 'Alamat Sekolah',
  DRIVE_FOLDER_ID: '',
  SPREADSHEET_ID: ''
};

function resetExecutionDbCache_() {
  _cachedSpreadsheet = null;
  _cachedSheetsMap = {};
  _memSheetCache = {};
  _dbInitDoneInExecution = false;
  if (typeof _activeBranding !== 'undefined') _activeBranding = null;
}

/**
 * Membaca ID Spreadsheet aktif dari ScriptProperties tanpa membuka SpreadsheetApp.openById().
 */
function getActiveSpreadsheetId_() {
  if (_cachedSpreadsheet) {
    try { return _cachedSpreadsheet.getId(); } catch (e) {}
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var keys = ['DB_SPREADSHEET_ID', 'CUSTOM_SPREADSHEET_ID'];
    for (var i = 0; i < keys.length; i++) {
      var id = props.getProperty(keys[i]);
      if (id && String(id).trim() !== '') {
        return extractGoogleId_(id);
      }
    }
  } catch (e2) {}
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      _cachedSpreadsheet = active;
      return active.getId();
    }
  } catch (e3) {}
  return BOOTSTRAP_SPREADSHEET_ID;
}

/**
 * Hierarki Koneksi Database Dinamis dengan Execution Memoization:
 * 1. _cachedSpreadsheet (0ms dalam 1 eksekusi)
 * 2. DB_SPREADSHEET_ID / CUSTOM_SPREADSHEET_ID di Script Properties
 * 3. Spreadsheet aktif (jika script bound ke sheet)
 * 4. BOOTSTRAP_SPREADSHEET_ID (pemasangan pertama) -> otomatis disimpan ke Script Properties
 */
function getSpreadsheet_() {
  if (_cachedSpreadsheet) return _cachedSpreadsheet;

  var props = PropertiesService.getScriptProperties();
  var keys = ['DB_SPREADSHEET_ID', 'CUSTOM_SPREADSHEET_ID'];
  for (var i = 0; i < keys.length; i++) {
    var id = props.getProperty(keys[i]);
    if (id && String(id).trim() !== '') {
      try {
        _cachedSpreadsheet = SpreadsheetApp.openById(extractGoogleId_(id));
        return _cachedSpreadsheet;
      } catch (e) {
        Logger.log('Gagal buka ' + keys[i] + ': ' + e.message);
      }
    }
  }
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      _cachedSpreadsheet = active;
      return _cachedSpreadsheet;
    }
  } catch (e2) {}

  var ss = SpreadsheetApp.openById(BOOTSTRAP_SPREADSHEET_ID);
  try {
    props.setProperty('DB_SPREADSHEET_ID', ss.getId());
  } catch (e3) {}
  _cachedSpreadsheet = ss;
  return _cachedSpreadsheet;
}

/**
 * Ekstrak Google ID dari URL Drive/Spreadsheet atau ID langsung.
 */
function extractGoogleId_(input) {
  var str = String(input || '').trim();
  if (!str) return '';
  var m = str.match(/[-\w]{25,}/);
  return m ? m[0] : str;
}

/**
 * Normalisasi URL gambar Google Drive agar tampil konsisten di HtmlService iframe.
 */
function normalizeDriveImageUrl_(url) {
  var str = String(url || '').trim();
  if (!str) return '';
  if (str.indexOf('drive.google.com') !== -1) {
    var id = extractGoogleId_(str);
    if (id) return 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1000';
  }
  return str;
}

/**
 * Inisialisasi & Sinkronisasi Struktur 12 Sheet Database (beserta kolom baru tanpa hapus data lama).
 */
function ensureDatabaseInitialized_(force) {
  if (_dbInitDoneInExecution && !force) {
    return { sheetsChecked: 0, sheetsCreated: 0, columnsAdded: 0 };
  }
  var cache = CacheService.getScriptCache();
  if (!force && cache.get('CBT_DB_READY') === '1') {
    _dbInitDoneInExecution = true;
    return { sheetsChecked: 0, sheetsCreated: 0, columnsAdded: 0 };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var report = { sheetsChecked: 0, sheetsCreated: 0, columnsAdded: 0 };

  try {
    var ss = getSpreadsheet_();
    var existingSheets = {};
    var sheets = ss.getSheets();
    for (var i = 0; i < sheets.length; i++) {
      existingSheets[sheets[i].getName()] = sheets[i];
    }

    for (var sheetName in SCHEMA_DEF) {
      if (!Object.prototype.hasOwnProperty.call(SCHEMA_DEF, sheetName)) continue;
      report.sheetsChecked++;
      var headers = SCHEMA_DEF[sheetName];
      var sheet = existingSheets[sheetName];
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        styleHeaderRow_(sheet, headers.length);
        sheet.setFrozenRows(1);
        _cachedSheetsMap[sheetName] = sheet;
        report.sheetsCreated++;
      } else if (sheet.getLastRow() === 0) {
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        styleHeaderRow_(sheet, headers.length);
        sheet.setFrozenRows(1);
      } else if (force) {
        var lastCol = Math.max(sheet.getLastColumn(), headers.length);
        var currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
          return String(h || '').trim();
        });
        if (sheet.getLastRow() <= 1) {
          var needHeaderSync = false;
          for (var h = 0; h < headers.length; h++) {
            if (currentHeaders[h] !== headers[h]) {
              needHeaderSync = true;
              break;
            }
          }
          if (needHeaderSync) {
            sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
            styleHeaderRow_(sheet, headers.length);
            sheet.setFrozenRows(1);
          }
        } else {
          // Tambahkan kolom baru ke ujung kanan baris header tanpa merusak data lama
          var missingCols = [];
          for (var mh = 0; mh < headers.length; mh++) {
            if (currentHeaders.indexOf(headers[mh]) === -1) {
              missingCols.push(headers[mh]);
            }
          }
          if (missingCols.length > 0) {
            var actualLastCol = sheet.getLastColumn();
            sheet.getRange(1, actualLastCol + 1, 1, missingCols.length).setValues([missingCols]);
            styleHeaderRow_(sheet, actualLastCol + missingCols.length);
            report.columnsAdded += missingCols.length;
          }
        }
      }
    }

    // Seed Settings jika masih kosong (1 baca + 1 batch tulis)
    var settingsSheet = ss.getSheetByName('Settings');
    var settingsMap = {};
    if (settingsSheet.getLastRow() > 1) {
      var sVals = settingsSheet.getRange(2, 1, settingsSheet.getLastRow() - 1, 2).getValues();
      for (var s = 0; s < sVals.length; s++) {
        if (sVals[s][0]) settingsMap[String(sVals[s][0])] = String(sVals[s][1] || '');
      }
    }
    var toAppendSettings = [];
    for (var key in DEFAULT_SETTINGS) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) continue;
      if (!Object.prototype.hasOwnProperty.call(settingsMap, key)) {
        toAppendSettings.push([key, DEFAULT_SETTINGS[key]]);
      }
    }
    if (toAppendSettings.length > 0) {
      settingsSheet.getRange(settingsSheet.getLastRow() + 1, 1, toAppendSettings.length, 2).setValues(toAppendSettings);
      invalidateSheetCache_('Settings');
    }

    cache.put('CBT_DB_READY', '1', 3600);
    _dbInitDoneInExecution = true;
    return report;
  } finally {
    lock.releaseLock();
  }
}

function styleHeaderRow_(sheet, colCount) {
  var range = sheet.getRange(1, 1, 1, colCount);
  range.setBackground('#1e3a8a');
  range.setFontColor('#ffffff');
  range.setFontWeight('bold');
  range.setVerticalAlignment('middle');
}

/* =========================================================
 * GRANULAR PER-SHEET CACHE SERVICE + EXECUTION MEMOIZATION
 * ========================================================= */

function getGlobalCacheEpoch_() {
  var cache = CacheService.getScriptCache();
  var v = cache.get('CBT_GLOBAL_EPOCH');
  if (!v) {
    v = String(Date.now());
    cache.put('CBT_GLOBAL_EPOCH', v, 21600);
  }
  return v;
}

function getCacheVersion_() {
  return getGlobalCacheEpoch_();
}

function getSheetCacheVersion_(sheetName) {
  var cache = CacheService.getScriptCache();
  var key = 'CBT_VER_' + sheetName;
  var v = cache.get(key);
  if (!v) {
    v = String(Date.now());
    cache.put(key, v, 21600);
  }
  return v;
}

function invalidateSheetCache_(sheetName) {
  delete _memSheetCache[sheetName];
  if (sheetName === 'Settings' && typeof _activeBranding !== 'undefined') {
    _activeBranding = null;
  }
  try {
    CacheService.getScriptCache().put('CBT_VER_' + sheetName, String(Date.now()) + '_' + Math.floor(Math.random() * 1000), 21600);
  } catch (e) {}
}

function clearAppCache_() {
  var cache = CacheService.getScriptCache();
  cache.put('CBT_GLOBAL_EPOCH', String(Date.now()) + '_' + Math.floor(Math.random() * 1000), 21600);
  resetExecutionDbCache_();
}

function getCachedJson_(key) {
  try {
    var cache = CacheService.getScriptCache();
    var fullKey = 'e' + getGlobalCacheEpoch_() + '_' + key;
    var meta = cache.get(fullKey);
    if (!meta) return null;
    if (meta.indexOf('__CHUNKS__:') === 0) {
      var count = parseInt(meta.split(':')[1], 10);
      var chunkKeys = [];
      for (var i = 0; i < count; i++) chunkKeys.push(fullKey + '_c' + i);
      var parts = cache.getAll(chunkKeys);
      var joined = '';
      for (var j = 0; j < count; j++) {
        if (!parts[chunkKeys[j]]) return null;
        joined += parts[chunkKeys[j]];
      }
      return JSON.parse(joined);
    }
    return JSON.parse(meta);
  } catch (e) {
    return null;
  }
}

function setCachedJson_(key, value, ttlSeconds) {
  try {
    var ttl = ttlSeconds || CACHE_TTL_SECONDS;
    var cache = CacheService.getScriptCache();
    var fullKey = 'e' + getGlobalCacheEpoch_() + '_' + key;
    var json = JSON.stringify(value);
    var maxChunk = 90000;
    if (json.length <= maxChunk) {
      cache.put(fullKey, json, ttl);
    } else {
      var count = Math.ceil(json.length / maxChunk);
      if (count > 12) return;
      var map = {};
      map[fullKey] = '__CHUNKS__:' + count;
      for (var i = 0; i < count; i++) {
        map[fullKey + '_c' + i] = json.substr(i * maxChunk, maxChunk);
      }
      cache.putAll(map, ttl);
    }
  } catch (e) {
    Logger.log('Cache put skipped (' + key + '): ' + e.message);
  }
}

function getSheetCachedJson_(sheetName) {
  var sheetVer = getSheetCacheVersion_(sheetName);
  return getCachedJson_('sv' + sheetVer + '_sh_' + sheetName);
}

function setSheetCachedJson_(sheetName, value, ttlSeconds) {
  var sheetVer = getSheetCacheVersion_(sheetName);
  setCachedJson_('sv' + sheetVer + '_sh_' + sheetName, value, ttlSeconds);
}

/* =========================================================
 * GENERIC SHEET CRUD & BATCH HELPERS
 * ========================================================= */

function getSheet_(sheetName) {
  if (_cachedSheetsMap[sheetName]) return _cachedSheetsMap[sheetName];
  ensureDatabaseInitialized_();
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    ensureDatabaseInitialized_(true);
    sheet = ss.getSheetByName(sheetName);
  }
  if (sheet) _cachedSheetsMap[sheetName] = sheet;
  return sheet;
}

function getSheetObjects_(sheetName, useCache) {
  if (useCache) {
    if (_memSheetCache[sheetName]) return _memSheetCache[sheetName];
    var cached = getSheetCachedJson_(sheetName);
    if (cached) {
      _memSheetCache[sheetName] = cached;
      return cached;
    }
  }

  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  var headers = SCHEMA_DEF[sheetName];
  if (lastRow <= 1) {
    _memSheetCache[sheetName] = [];
    if (useCache) setSheetCachedJson_(sheetName, []);
    return [];
  }

  var lastCol = Math.max(sheet.getLastColumn(), headers.length);
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var actualHeaders = values[0];

  // Pre-compute indeks kolom di luar loop baris agar jauh lebih cepat
  var colIndices = [];
  for (var h = 0; h < headers.length; h++) {
    var idx = actualHeaders.indexOf(headers[h]);
    colIndices.push(idx === -1 ? h : idx);
  }

  var list = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var isEmpty = true;
    for (var c = 0; c < headers.length; c++) {
      var chk = row[colIndices[c]];
      if (chk !== '' && chk !== null && chk !== undefined) {
        isEmpty = false;
        break;
      }
    }
    if (isEmpty) continue;

    var obj = { _rowIndex: r + 1 };
    for (var c2 = 0; c2 < headers.length; c2++) {
      var colName = headers[c2];
      var val = row[colIndices[c2]];
      if (val instanceof Date) {
        val = formatCellDate_(colName, val);
      }
      obj[colName] = (val === undefined || val === null) ? '' : val;
    }
    list.push(obj);
  }

  _memSheetCache[sheetName] = list;
  if (useCache) setSheetCachedJson_(sheetName, list);
  return list;
}

function formatCellDate_(colName, dateObj) {
  var tz = Session.getScriptTimeZone() || 'Asia/Makassar';
  if (colName === 'ExamDate') {
    return Utilities.formatDate(dateObj, tz, 'yyyy-MM-dd');
  }
  if (colName === 'StartTime' || colName === 'EndTime') {
    if (dateObj.getFullYear() < 1970) {
      return Utilities.formatDate(dateObj, tz, 'HH:mm');
    }
    return dateObj.toISOString();
  }
  return dateObj.toISOString();
}

function objectToRowArray_(sheetName, obj) {
  var headers = SCHEMA_DEF[sheetName];
  var row = [];
  for (var i = 0; i < headers.length; i++) {
    var val = obj[headers[i]];
    row.push(val === undefined || val === null ? '' : val);
  }
  return row;
}

function appendRowObject_(sheetName, obj) {
  var sheet = getSheet_(sheetName);
  var row = objectToRowArray_(sheetName, obj);
  sheet.appendRow(row);
  invalidateSheetCache_(sheetName);
  return obj;
}

function appendRowsBatch_(sheetName, objects) {
  if (!objects || objects.length === 0) return;
  var sheet = getSheet_(sheetName);
  var headers = SCHEMA_DEF[sheetName];
  var rows = [];
  for (var i = 0; i < objects.length; i++) {
    rows.push(objectToRowArray_(sheetName, objects[i]));
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  invalidateSheetCache_(sheetName);
}

function upsertRowObject_(sheetName, idCol, obj) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_(sheetName);
    var headers = SCHEMA_DEF[sheetName];
    var idIdx = headers.indexOf(idCol);
    var createdIdx = headers.indexOf('CreatedAt');
    var lastRow = sheet.getLastRow();
    var targetVal = String(obj[idCol] || '');

    if (lastRow > 1 && targetVal) {
      var ids = sheet.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === targetVal) {
          // Pertahankan CreatedAt asli bila sedang update
          if (createdIdx !== -1 && !obj._forceCreatedAt) {
            var existingCreated = sheet.getRange(i + 2, createdIdx + 1).getValue();
            if (existingCreated) {
              obj.CreatedAt = (existingCreated instanceof Date) ? existingCreated.toISOString() : String(existingCreated);
            }
          }
          var updateValues = objectToRowArray_(sheetName, obj);
          sheet.getRange(i + 2, 1, 1, headers.length).setValues([updateValues]);
          invalidateSheetCache_(sheetName);
          return obj;
        }
      }
    }

    sheet.appendRow(objectToRowArray_(sheetName, obj));
    invalidateSheetCache_(sheetName);
    return obj;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Tulis massal seluruh pasangan Key/Value ke sheet Settings dalam 1 transaksi batch.
 */
function upsertSettingsBatch_(pairs) {
  if (!pairs) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_('Settings');
    var lastRow = sheet.getLastRow();
    var existingRows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 2).getValues() : [];
    var rowMap = {};
    for (var i = 0; i < existingRows.length; i++) {
      var k = String(existingRows[i][0] || '').trim();
      if (k) rowMap[k] = i;
    }

    for (var key in pairs) {
      if (!Object.prototype.hasOwnProperty.call(pairs, key)) continue;
      if (rowMap[key] !== undefined) {
        existingRows[rowMap[key]][1] = pairs[key];
      } else {
        rowMap[key] = existingRows.length;
        existingRows.push([key, pairs[key]]);
      }
    }

    if (existingRows.length > 0) {
      sheet.getRange(2, 1, existingRows.length, 2).setValues(existingRows);
    }
    invalidateSheetCache_('Settings');
  } finally {
    lock.releaseLock();
  }
}

function updateRowFieldsWhere_(sheetName, matchCol, matchVal, updates) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_(sheetName);
    var headers = SCHEMA_DEF[sheetName];
    var matchIdx = headers.indexOf(matchCol);
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1) return false;

    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    var updated = false;
    for (var r = 0; r < data.length; r++) {
      if (String(data[r][matchIdx]) === String(matchVal)) {
        for (var k in updates) {
          if (Object.prototype.hasOwnProperty.call(updates, k)) {
            var colIdx = headers.indexOf(k);
            if (colIdx !== -1) data[r][colIdx] = updates[k];
          }
        }
        sheet.getRange(r + 2, 1, 1, headers.length).setValues([data[r]]);
        updated = true;
      }
    }
    if (updated) invalidateSheetCache_(sheetName);
    return updated;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Update banyak baris sekaligus dalam 1 batch read + 1 batch write (jauh lebih cepat daripada loop).
 */
function batchUpdateRowsByKey_(sheetName, keyCol, updatesByKeyMap) {
  if (!updatesByKeyMap || Object.keys(updatesByKeyMap).length === 0) return 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_(sheetName);
    var headers = SCHEMA_DEF[sheetName];
    var keyIdx = headers.indexOf(keyCol);
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1 || keyIdx === -1) return 0;

    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    var count = 0;
    for (var r = 0; r < data.length; r++) {
      var keyVal = String(data[r][keyIdx] || '');
      var upd = updatesByKeyMap[keyVal];
      if (!upd) continue;
      for (var field in upd) {
        if (Object.prototype.hasOwnProperty.call(upd, field)) {
          var colIdx = headers.indexOf(field);
          if (colIdx !== -1) data[r][colIdx] = upd[field];
        }
      }
      count++;
    }
    if (count > 0) {
      sheet.getRange(2, 1, data.length, headers.length).setValues(data);
      invalidateSheetCache_(sheetName);
    }
    return count;
  } finally {
    lock.releaseLock();
  }
}

function deleteRowsWhere_(sheetName, matchCol, matchVal) {
  return deleteRowsWherePredicate_(sheetName, function (rowObj) {
    return String(rowObj[matchCol] || '') === String(matchVal);
  });
}

/**
 * Menghapus banyak baris berdasarkan predikat dalam 1 operasi tulis ulang batch yang cepat.
 */
function deleteRowsWherePredicate_(sheetName, predicateFn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_(sheetName);
    var headers = SCHEMA_DEF[sheetName];
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1) return 0;

    var lastCol = Math.max(sheet.getLastColumn(), headers.length);
    var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
    var actualHeaders = values[0];
    var colIndices = [];
    for (var h = 0; h < headers.length; h++) {
      var idx = actualHeaders.indexOf(headers[h]);
      colIndices.push(idx === -1 ? h : idx);
    }

    var keptRows = [];
    var deleted = 0;
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        var val = row[colIndices[c]];
        if (val instanceof Date) val = formatCellDate_(headers[c], val);
        obj[headers[c]] = (val === undefined || val === null) ? '' : val;
      }
      if (predicateFn(obj)) {
        deleted++;
      } else {
        keptRows.push(row);
      }
    }

    if (deleted > 0) {
      sheet.getRange(2, 1, values.length - 1, lastCol).clearContent();
      if (keptRows.length > 0) {
        sheet.getRange(2, 1, keptRows.length, lastCol).setValues(keptRows);
      }
      invalidateSheetCache_(sheetName);
    }
    return deleted;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Membersihkan sesi kadaluarsa dari sheet Sessions & CacheService.
 */
function purgeExpiredSessions_() {
  var nowMs = Date.now();
  var cache = CacheService.getScriptCache();
  return deleteRowsWherePredicate_('Sessions', function (rowObj) {
    if (!rowObj.ExpiresAt) return false;
    var expMs = new Date(rowObj.ExpiresAt).getTime();
    var expired = !isNaN(expMs) && expMs < nowMs;
    if (expired && rowObj.SessionToken) {
      try { cache.remove('SESSION_' + rowObj.SessionToken); } catch (e) {}
    }
    return expired;
  });
}

/* =========================================================
 * SETTINGS & GOOGLE DRIVE STORAGE HELPER
 * ========================================================= */

function getSettingsMap_(useCache) {
  var rows = getSheetObjects_('Settings', useCache !== false);
  var map = {};
  for (var key in DEFAULT_SETTINGS) {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      map[key] = DEFAULT_SETTINGS[key];
    }
  }
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].Key) {
      map[String(rows[i].Key)] = String(rows[i].Value || '');
    }
  }
  map.SCHOOL_LOGO_RAW = map.SCHOOL_LOGO || '';
  map.SCHOOL_LOGO = map.SCHOOL_LOGO ? normalizeDriveImageUrl_(map.SCHOOL_LOGO) : FALLBACK_LOGO_URL;
  map.SPREADSHEET_ID = getActiveSpreadsheetId_();
  return map;
}

/**
 * Folder penyimpanan media dibaca dari Settings.DRIVE_FOLDER_ID.
 * Bila belum diatur / tidak dapat diakses, dibuatkan folder baru
 * "CBT Pro - Media" dan ID-nya langsung disimpan ke database.
 */
function getDriveFolder_() {
  var settings = getSettingsMap_(true);
  var folderId = extractGoogleId_(settings.DRIVE_FOLDER_ID || '');
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {
      Logger.log('Folder Drive di database tidak dapat diakses: ' + e.message);
    }
  }
  var folder = DriveApp.createFolder('CBT Pro - Media');
  upsertRowObject_('Settings', 'Key', { Key: 'DRIVE_FOLDER_ID', Value: folder.getId() });
  return folder;
}

/**
 * Unggah file base64 (gambar logo / gambar soal / media Word) ke folder Google Drive default.
 */
function uploadBase64ToDrive_(base64Data, mimeType, fileName) {
  if (!base64Data) return '';
  var cleanBase64 = String(base64Data);
  var detectedMime = mimeType || 'image/png';
  if (cleanBase64.indexOf('data:') === 0) {
    var parts = cleanBase64.split(',');
    var header = parts[0] || '';
    var m = header.match(/data:([^;]+);base64/);
    if (m) detectedMime = m[1];
    cleanBase64 = parts[1] || '';
  }

  var bytes = Utilities.base64Decode(cleanBase64);
  var blob = Utilities.newBlob(bytes, detectedMime, fileName || ('cbt_asset_' + Date.now() + '.png'));
  var folder = getDriveFolder_();
  var file = folder.createFile(blob);

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err1) {
    try {
      file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (err2) {
      Logger.log('Drive sharing warning: ' + err2.message);
    }
  }

  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000';
}

/* =========================================================
 * ID GENERATOR & ZONA WAKTU SEKOLAH
 * ========================================================= */

function generateId_(prefix) {
  var rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return prefix + '-' + Date.now().toString(36).toUpperCase() + rand;
}

function getSchoolTimezoneIana_(tzCode) {
  var code = String(tzCode || 'WITA').toUpperCase();
  if (code === 'WIB') return 'Asia/Jakarta';
  if (code === 'WIT') return 'Asia/Jayapura';
  return 'Asia/Makassar';
}

function getTimezoneOffsetMs_(tzCode) {
  var code = String(tzCode || 'WITA').toUpperCase();
  if (code === 'WIB') return 7 * 3600 * 1000;
  if (code === 'WIT') return 9 * 3600 * 1000;
  return 8 * 3600 * 1000;
}

/**
 * Mengurai tanggal "YYYY-MM-DD" dan jam "HH:mm" sesuai zona waktu sekolah (WIB/WITA/WIT)
 * menjadi epoch milidetik UTC yang akurat.
 */
function parseSchoolDateTimeMs_(dateStr, timeStr, tzCode) {
  var dParts = String(dateStr || '').split('-');
  var tParts = String(timeStr || '00:00').split(':');
  if (dParts.length < 3) return NaN;
  var year = parseInt(dParts[0], 10);
  var month = parseInt(dParts[1], 10) - 1;
  var day = parseInt(dParts[2], 10);
  var hour = parseInt(tParts[0] || '0', 10);
  var minute = parseInt(tParts[1] || '0', 10);
  var utcMs = Date.UTC(year, month, day, hour, minute, 0);
  return utcMs - getTimezoneOffsetMs_(tzCode);
}

function formatIsoInSchoolTz_(isoStr, tzCode) {
  if (!isoStr) return '-';
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return Utilities.formatDate(d, getSchoolTimezoneIana_(tzCode), 'dd/MM/yyyy HH:mm') + ' ' + (tzCode || 'WITA');
}

function parseBool_(val) {
  if (typeof val === 'boolean') return val;
  var s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'ya' || s === 'yes';
}

function safeJsonParse_(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch (e) {
    return fallback;
  }
}
