// Loads every model (used by db.ensureIndexes and the route check).
require("../context/tenantContext"); // registers the tenant-scope plugin BEFORE any model compiles
module.exports = {
  User: require("./User"),
  Organization: require("./Organization"),
  WhatsAppNumber: require("./WhatsAppNumber"),
  WhatsAppConnectionAttempt: require("./WhatsAppConnectionAttempt"),
  Contact: require("./Contact"),
  ImportJob: require("./ImportJob"),
  Template: require("./Template"),
  Campaign: require("./Campaign"),
  CampaignRecipient: require("./CampaignRecipient"),
  FollowUpRule: require("./FollowUpRule"),
  Conversation: require("./Conversation"),
  Message: require("./Message"),
  Lead: require("./Lead"),
  AiScript: require("./AiScript"),
  Notification: require("./Notification"),
  AuditLog: require("./AuditLog"),
  MessageStat: require("./MessageStat"),
  WebhookInbox: require("./WebhookInbox"),
  NumberDailyUsage: require("./NumberDailyUsage"),
  Payment: require("./Payment"),
};
