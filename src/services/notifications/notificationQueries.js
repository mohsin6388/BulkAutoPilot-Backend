const { Notification } = require("../../models");
const ApiError = require("../../utils/ApiError");

const ser = (n, userId) => ({ id: String(n._id), type: n.type, title: n.title, body: n.body, link: n.link, read: (n.readBy || []).some((u) => String(u) === String(userId)), createdAt: n.createdAt });

async function list(orgId, userId, { page, limit, unreadOnly }) {
  const q = { orgId };
  if (unreadOnly) q.readBy = { $ne: userId };
  const [items, total, unread] = await Promise.all([
    Notification.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(q),
    Notification.countDocuments({ orgId, readBy: { $ne: userId } }),
  ]);
  return { items: items.map((n) => ser(n, userId)), page, limit, total, pages: Math.ceil(total / limit), unread };
}
async function markRead(orgId, userId, id) {
  const r = await Notification.updateOne({ _id: id, orgId }, { $addToSet: { readBy: userId } });
  if (!r.matchedCount) throw ApiError.notFound("Notification not found.");
  return { read: true };
}
async function markAllRead(orgId, userId) {
  const r = await Notification.updateMany({ orgId, readBy: { $ne: userId } }, { $addToSet: { readBy: userId } });
  return { updated: r.modifiedCount };
}
module.exports = { list, markRead, markAllRead };
