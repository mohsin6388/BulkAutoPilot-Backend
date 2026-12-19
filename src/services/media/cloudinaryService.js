const cloudinary = require("cloudinary").v2;
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");

const configured = () => !!(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);
let ready = false;
function init() {
  if (ready) return;
  cloudinary.config({ cloud_name: env.cloudinary.cloudName, api_key: env.cloudinary.apiKey, api_secret: env.cloudinary.apiSecret, secure: true });
  ready = true;
}

/** Uploads a buffer, returns a public HTTPS URL (WhatsApp fetches template header media from a link). */
function uploadBuffer(buffer, { folder, mimeType }) {
  if (!configured()) throw ApiError.badRequest("Media hosting is not configured on the server (CLOUDINARY_*).", null, "MEDIA_NOT_CONFIGURED");
  init();
  const resource_type = mimeType === "application/pdf" ? "raw" : mimeType?.startsWith("video/") ? "video" : "image";
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder: `bulkautopilot/${folder}`, resource_type, use_filename: false, unique_filename: true }, (err, res) => (err ? reject(err) : resolve(res.secure_url)));
    stream.end(buffer);
  });
}
module.exports = { uploadBuffer, configured };
