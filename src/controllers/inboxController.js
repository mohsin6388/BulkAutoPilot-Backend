const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const inbox = require("../services/inbox/inboxService");
const script = require("../services/ai/scriptService");
const { audit } = require("../services/audit/auditService");

const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.list(req.org._id, req.query)));
const detail = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.detail(req.org._id, req.params.id)));
const messages = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.messages(req.org._id, req.params.id, req.query)));
const markRead = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.markRead(req.org, req.params.id)));
const handled = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.setHandled(req.org, req.params.id, req.body.handled), req.body.handled ? "Marked as handled." : "Marked as open."));
const aiPause = asyncHandler(async (req, res) => {
  const r = await inbox.setAiPaused(req.org, req.params.id, req.body.paused);
  await audit(req, req.body.paused ? "ai.pause_conversation" : "ai.resume_conversation", { entity: "conversation", entityId: req.params.id });
  ApiResponse.ok(res, r, req.body.paused ? "AI paused for this chat." : "AI resumed for this chat.");
});
const reply = asyncHandler(async (req, res) => ApiResponse.created(res, await inbox.reply(req.org, req.user, req.params.id, req.body), "Message sent."));
const unread = asyncHandler(async (req, res) => ApiResponse.ok(res, await inbox.unreadCount(req.org._id)));

// AI script
const getScript = asyncHandler(async (req, res) => ApiResponse.ok(res, { ...script.serialize(await script.get(req.org._id)) }));
const saveScript = asyncHandler(async (req, res) => {
  const r = await script.save(req.org._id, req.user._id, req.body);
  await audit(req, "ai.script_save", { entity: "ai_script", meta: { length: r.instructions.length } });
  ApiResponse.ok(res, r, "AI script saved.");
});
const resetScript = asyncHandler(async (req, res) => {
  const r = await script.reset(req.org._id, req.user._id);
  await audit(req, "ai.script_reset", { entity: "ai_script" });
  ApiResponse.ok(res, r, "Script reset to the default.");
});
const improveScript = asyncHandler(async (req, res) => ApiResponse.ok(res, await script.improve(req.org._id, req.body), "Here is an improved version. Review it before saving."));
const examples = asyncHandler(async (req, res) => ApiResponse.ok(res, script.examples()));

module.exports = { list, detail, messages, markRead, handled, aiPause, reply, unread, getScript, saveScript, resetScript, improveScript, examples };
