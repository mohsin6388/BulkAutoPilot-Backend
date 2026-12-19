const { z, email, password } = require("./common");
const { isValidTimezone } = require("../utils/time");

const phoneField = z.string().trim().min(6, "Enter a valid phone number").max(25);
const tz = z.string().trim().refine(isValidTimezone, "Invalid timezone");

const signup = {
  body: z.object({
    name: z.string().trim().min(1).max(120),
    email,
    phone: phoneField,
    password,
    companyName: z.string().trim().min(2).max(160),
    country: z.string().trim().length(2).toUpperCase().default("IN"),
    timezone: tz.optional(),
  }),
};
const verifyEmail = { body: z.object({ token: z.string().trim().min(20).max(200) }) };
const resendVerification = { body: z.object({ email }) };
const login = { body: z.object({ email, password: z.string().min(1).max(128) }) };
const forgot = { body: z.object({ email }) };
const reset = { body: z.object({ token: z.string().trim().min(20).max(200), password }) };
const changePassword = { body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }) };
const updateProfile = {
  body: z.object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: phoneField.optional(),
    organization: z
      .object({ name: z.string().trim().min(2).max(160).optional(), timezone: tz.optional(), country: z.string().trim().length(2).toUpperCase().optional() })
      .optional(),
  }),
};
const acceptInvite = { body: z.object({ token: z.string().trim().min(20).max(200), password, name: z.string().trim().min(1).max(120).optional() }) };

module.exports = { signup, verifyEmail, resendVerification, login, forgot, reset, changePassword, updateProfile, acceptInvite };
