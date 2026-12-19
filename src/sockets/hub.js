/** Tiny holder so services can emit realtime events without importing socket.io (avoids circular requires). */
let io = null;
const setIo = (instance) => { io = instance; };
function emitToOrg(orgId, event, payload) {
  try { if (io && orgId) io.to(`org:${String(orgId)}`).emit(event, payload); } catch { /* realtime is best-effort */ }
}
module.exports = { setIo, emitToOrg };
