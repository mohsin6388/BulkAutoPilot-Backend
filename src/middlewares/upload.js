const multer = require("multer");
const ApiError = require("../utils/ApiError");
const env = require("../config/env");

const SHEET_MIME = new Set([
  "text/csv", "application/csv", "text/plain", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream",
]);

/** CSV / XLSX uploads (memory storage, size-limited). */
const sheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.import.maxFileMb * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx)$/i.test(file.originalname || "") && SHEET_MIME.has(file.mimetype);
    cb(ok ? null : ApiError.badRequest("Please upload a .csv or .xlsx file."), ok);
  },
}).single("file");

const MEDIA_MIME = new Set(["image/jpeg", "image/png", "video/mp4", "application/pdf"]);
/** Template header media: jpeg/png (5MB), mp4 (16MB), pdf (100MB limit by Meta; we cap at 16MB). */
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = MEDIA_MIME.has(file.mimetype);
    cb(ok ? null : ApiError.badRequest("Allowed media: JPG, PNG, MP4 or PDF."), ok);
  },
}).single("file");

/** Wrap multer so its errors flow into the shared error handler. */
const wrap = (mw) => (req, res, next) => mw(req, res, (err) => next(err));
module.exports = { sheetUpload: wrap(sheetUpload), mediaUpload: wrap(mediaUpload) };
