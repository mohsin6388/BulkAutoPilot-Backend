const router = require("express").Router();
const c = require("../controllers/authController");
const v = require("../validators/auth");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { authLimiter, mailLimiter } = require("../middlewares/rateLimit");

router.post("/signup", authLimiter, validate(v.signup), c.signup);
router.post("/verify-email", authLimiter, validate(v.verifyEmail), c.verifyEmail);
router.post("/resend-verification", mailLimiter, validate(v.resendVerification), c.resendVerification);
router.post("/login", authLimiter, validate(v.login), c.login);
router.post("/refresh", authLimiter, c.refresh);
router.post("/logout", c.logout);
router.post("/forgot-password", mailLimiter, validate(v.forgot), c.forgotPassword);
router.post("/reset-password", authLimiter, validate(v.reset), c.resetPassword);
router.post("/accept-invite", authLimiter, validate(v.acceptInvite), c.acceptInvite);

router.get("/me", authenticate, c.getMe);
router.patch("/me", authenticate, validate(v.updateProfile), c.updateProfile);
router.post("/change-password", authenticate, validate(v.changePassword), c.changePassword);

module.exports = router;
