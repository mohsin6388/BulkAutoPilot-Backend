// // Loaded first by every test: deterministic, secret-free test environment (no real credentials anywhere).
// process.env.NODE_ENV = "test";
// process.env.META_WHATSAPP_APP_SECRET = "test_app_secret_value_1234567890";
// process.env.META_WHATSAPP_VERIFY_TOKEN = "test_verify_token_abc";
// process.env.PUBLIC_API_URL = "https://api.example.test";
// process.env.ENCRYPTION_KEY = "test_encryption_key_0123456789abcdef";
// process.env.JWT_ACCESS_SECRET = "test_access_secret_0123456789abcdef0123";
// process.env.JWT_REFRESH_SECRET = "test_refresh_secret_0123456789abcdef012";
// process.env.RATE_LIMIT_MAX = "100000";
// process.env.AUTH_RATE_LIMIT_MAX = "100000";
// process.env.BULK_SEND_INTERVAL_MS = "0";
// process.env.META_APP_ID = "1234567890";
// process.env.LOG_LEVEL = "error";

// Loaded first by every test: deterministic, secret-free test environment (no real credentials anywhere).
process.env.NODE_ENV = "test";
process.env.META_WHATSAPP_APP_SECRET = "test_app_secret_value_1234567890";
process.env.META_WHATSAPP_VERIFY_TOKEN = "test_verify_token_abc";
process.env.PUBLIC_API_URL = "https://api.example.test";
process.env.ENCRYPTION_KEY = "test_encryption_key_0123456789abcdef";
process.env.JWT_ACCESS_SECRET = "test_access_secret_0123456789abcdef0123";
process.env.JWT_REFRESH_SECRET = "test_refresh_secret_0123456789abcdef012";
process.env.RATE_LIMIT_MAX = "100000";
process.env.AUTH_RATE_LIMIT_MAX = "100000";
process.env.BULK_SEND_INTERVAL_MS = "0";
process.env.META_APP_ID = "1234567890";
process.env.LOG_LEVEL = "error";
// webhook entrances: the legacy Meta-facing endpoint stays reachable in tests next to the forwarded Visitsly one
process.env.WEBHOOK_INGEST_MODE = "both";
process.env.INTERNAL_WEBHOOK_SECRET =
  "test_internal_webhook_secret_0123456789abcdef";
