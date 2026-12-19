const env = require("../config/env");
/** Common throwaway providers (extend with DISPOSABLE_EMAIL_DOMAINS in .env). */
const BUILT_IN = [
  "mailinator.com","guerrillamail.com","guerrillamail.net","guerrillamail.org","10minutemail.com","10minutemail.net","tempmail.com","temp-mail.org","temp-mail.io",
  "throwawaymail.com","yopmail.com","yopmail.fr","trashmail.com","trashmail.net","getnada.com","nada.email","sharklasers.com","grr.la","maildrop.cc","dispostable.com",
  "fakeinbox.com","mintemail.com","mailnesia.com","mohmal.com","emailondeck.com","tempinbox.com","spamgourmet.com","mailcatch.com","burnermail.io","moakt.com",
  "tmail.ws","tmpmail.org","tmpmail.net","dropmail.me","harakirimail.com","inboxkitten.com","luxusmail.org","mytemp.email","tempail.com","tempr.email","discard.email","33mail.com","mailpoof.com","emailfake.com","fakemail.net","minuteinbox.com","spambox.us","anonbox.net","guerrillamailblock.com","mail-temp.com","tempmailo.com","1secmail.com","1secmail.net","1secmail.org",
];
const set = new Set([...BUILT_IN, ...env.disposableEmailDomains]);
const isDisposable = (email) => set.has(String(email).split("@")[1]?.toLowerCase());
module.exports = { isDisposable };
