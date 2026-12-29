const mongoose = require("mongoose");

const ROLES = ["owner", "member"];

const userSchema = new mongoose.Schema(
  {
    // null until the e-mail is verified (organization is created only after verification) or the invite is accepted
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", default: null, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, default: null }, // digits, international format
    name: { type: String, trim: true, maxlength: 120, default: "" },
    passwordHash: { type: String, select: false, default: null },
    role: { type: String, enum: ROLES, default: "owner" },
    isActive: { type: Boolean, default: true },
    lifetimeFreeAccess: { type: Boolean, default: false },
    emailVerified: { type: Boolean, default: false },
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: Date,
    lastLoginIp: String,

    // pending signup (held until the e-mail link is clicked)
    pendingSignup: {
      companyName: String,
      country: String,
      timezone: String,
      createdAt: Date,
    },
    // TTL: set only while unverified; removed on verification. Unverified signups vanish automatically.
    pendingExpiresAt: { type: Date, default: null },
    emailVerificationHash: { type: String, select: false, default: null },
    emailVerificationExpires: { type: Date, default: null },
    verificationLastSentAt: Date,

    passwordResetHash: { type: String, select: false, default: null },
    passwordResetExpires: { type: Date, default: null },

    // refresh token rotation (hashed) + 30s grace for parallel tabs
    refreshTokenHash: { type: String, select: false, default: null },
    prevRefreshTokenHash: { type: String, select: false, default: null },
    prevRefreshRotatedAt: { type: Date, select: false, default: null },

    // team invites
    inviteStatus: { type: String, enum: ["none", "invited", "accepted"], default: "none" },
    inviteHash: { type: String, select: false, default: null },
    inviteExpires: { type: Date, default: null },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

userSchema.set("tenantScope", false);
// Verified users: one account per e-mail, one per phone. Unverified signups may repeat (replaced on re-signup).
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { emailVerified: true, phone: { $type: "string" } } });
userSchema.index({ pendingExpiresAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { pendingExpiresAt: { $type: "date" } } });
userSchema.index({ emailVerificationHash: 1 }, { sparse: true });
userSchema.index({ passwordResetHash: 1 }, { sparse: true });
userSchema.index({ inviteHash: 1 }, { sparse: true });
userSchema.index({ orgId: 1, isActive: 1 });

userSchema.methods.toSafe = function toSafe() {
  return {
    id: String(this._id),
    orgId: this.orgId ? String(this.orgId) : null,
    email: this.email,
    phone: this.phone,
    name: this.name,
    role: this.role,
    isActive: this.isActive,
    emailVerified: this.emailVerified,
    inviteStatus: this.inviteStatus,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

const User = mongoose.model("User", userSchema);
User.ROLES = ROLES;
module.exports = User;
